// The queue holds the visits waiting for a doctor:
// "ready" (waiting_doctor, has a priority) first, then "awaiting" (registered, first exam).
import { PRIORITIES } from '../../constants/enums.js';
import { FAIRNESS_QUOTA } from '../../constants/rules.js';
import { Visit } from '../../models/index.js';

const byPriorityThenDue = (a, b) =>
  PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority) || a.dueAt - b.dueAt;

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

function toQueueItem(visit, position, chosenByFairness) {
  const { patient, assignedDoctor } = visit;
  return {
    visitId: visit.id,
    visitCode: visit.visitCode,
    patient: { name: patient.fullName, age: patient.age, gender: patient.gender },
    priority: visit.priority,
    status: visit.status,
    arrivalTime: visit.arrivalTime,
    dueAt: visit.dueAt,
    fairnessApplied: chosenByFairness || visit.fairnessApplied,
    assignedDoctor: assignedDoctor?.name ?? null,
    position,
  };
}

export async function getQueue(filter = 'all') {
  const [ready, awaiting] = await Promise.all([
    Visit.find({ status: 'waiting_doctor' }).populate(['patient', 'assignedDoctor']),
    Visit.find({ status: 'registered' }).sort({ arrivalTime: 1 }).populate(['patient', 'assignedDoctor']),
  ]);
  ready.sort(byPriorityThenDue);

  // Fairness: the longest-waiting patient jumps to the front.
  let chosen = null;
  if (ready.length > 1 && (await fairnessIsDue())) {
    const longestWaiting = ready.reduce((a, b) => (b.arrivalTime < a.arrivalTime ? b : a));
    if (longestWaiting !== ready[0]) {
      chosen = longestWaiting;
      ready.splice(ready.indexOf(chosen), 1);
      ready.unshift(chosen);
    }
  }

  const all = [...ready, ...awaiting].map((visit, i) => toQueueItem(visit, i + 1, visit === chosen));
  const groups = {
    all,
    ready: all.slice(0, ready.length),
    awaiting: all.slice(ready.length),
    ...Object.fromEntries(PRIORITIES.map((p) => [p, all.filter((item) => item.priority === p)])),
  };

  return {
    serverTime: new Date(),
    fairnessBanner: Boolean(chosen),
    counts: Object.fromEntries(Object.entries(groups).map(([name, items]) => [name, items.length])),
    items: groups[filter],
  };
}
