// The doctor queue holds every open visit: "ready" (has a priority and waits for, or is with,
// a doctor) first, then "awaiting" (no priority yet) by arrival time.
import { OPEN_VISIT_STATUSES, PRIORITIES } from '../../constants/enums.js';
import { FAIRNESS_QUOTA, OVERDUE_STATUSES, READY_STATUSES } from '../../constants/rules.js';
import { User, Visit } from '../../models/index.js';
import { notify } from '../notifications/notifications.service.js';

const byPriorityThenDue = (a, b) =>
  PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority) || a.dueAt - b.dueAt;

const isReady = (visit) => Boolean(visit.priority) && READY_STATUSES.includes(visit.status);

// True when the last FAIRNESS_QUOTA cases taken after their AI result were all critical.
// "Taken" is the `assigned` timeline event that follows the AI result.
async function fairnessIsDue() {
  const taken = await Visit.aggregate([
    { $match: { priority: { $ne: null } } },
    { $unwind: '$timeline' },
    { $match: { 'timeline.event': 'assigned', $expr: { $gte: ['$timeline.at', '$prioritySetAt'] } } },
    { $sort: { 'timeline.at': -1 } },
    { $limit: FAIRNESS_QUOTA },
    { $project: { priority: 1 } },
  ]);
  return taken.length === FAIRNESS_QUOTA && taken.every(({ priority }) => priority === 'critical');
}

// `chosen` is the visit the fairness rule moved to the front, or null.
export async function orderQueue() {
  const open = await Visit.find({ status: { $in: OPEN_VISIT_STATUSES } })
    .sort({ arrivalTime: 1, _id: 1 })
    .populate(['patient', 'assignedDoctor']);
  const ready = open.filter(isReady).sort(byPriorityThenDue);
  const awaiting = open.filter((visit) => !isReady(visit));

  // Only a patient nobody has taken can get the next slot. When the longest-waiting one is
  // critical, the normal order already serves them.
  const longestWaiting = open.find((visit) => visit.status === 'waiting_doctor' && visit.priority);
  const chosen =
    longestWaiting && longestWaiting.priority !== 'critical' && (await fairnessIsDue())
      ? longestWaiting
      : null;

  return {
    ready: chosen ? [chosen, ...ready.filter((visit) => visit !== chosen)] : ready,
    awaiting,
    chosen,
  };
}

function toQueueItem(visit, position, chosenByFairness) {
  const { patient, assignedDoctor } = visit;
  return {
    visitId: visit.id,
    visitCode: visit.visitCode,
    patient: { name: patient.fullName, age: patient.age, gender: patient.gender },
    priority: visit.priority,
    aiUnavailable: visit.aiUnavailable,
    status: visit.status,
    arrivalTime: visit.arrivalTime,
    dueAt: visit.dueAt,
    fairnessApplied: chosenByFairness || visit.fairnessApplied,
    assignedDoctor: assignedDoctor?.name ?? null,
    position,
  };
}

export async function getQueue(filter = 'all') {
  const { ready, awaiting, chosen } = await orderQueue();
  const all = [...ready, ...awaiting].map((visit, i) => toQueueItem(visit, i + 1, visit === chosen));
  const readyItems = all.slice(0, ready.length);
  const groups = {
    all,
    ready: readyItems,
    awaiting: all.slice(ready.length),
    ...Object.fromEntries(PRIORITIES.map((p) => [p, readyItems.filter((item) => item.priority === p)])),
  };

  return {
    serverTime: new Date(),
    fairnessBanner: Boolean(chosen),
    counts: Object.fromEntries(Object.entries(groups).map(([name, items]) => [name, items.length])),
    items: groups[filter],
  };
}

// A queue item has no "overdue" field: clients compare `dueAt` with `serverTime`. The back-end
// flags an overdue case by telling the staff, once.
export async function flagOverdueVisits(now = new Date()) {
  const late = await Visit.find({
    status: { $in: OVERDUE_STATUSES },
    dueAt: { $lte: now },
    overdueAt: null,
  }).populate('patient');
  const activeStaff = (role) => User.distinct('_id', { role, status: 'active' });

  for (const visit of late) {
    const { modifiedCount } = await Visit.updateOne({ _id: visit._id, overdueAt: null }, { overdueAt: now });
    if (!modifiedCount) continue;

    const message = {
      type: 'visit_overdue',
      title: 'Waiting time exceeded',
      body: `${visit.patient.fullName} · ${visit.visitCode} has passed the allowed waiting time.`,
    };
    await notify(await activeStaff('receptionist'), { ...message, link: '/queue' });
    const doctors = visit.assignedDoctor ? [visit.assignedDoctor] : await activeStaff('doctor');
    await notify(doctors, { ...message, link: `/cases/${visit.id}` });
  }
}
