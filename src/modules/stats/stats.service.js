// Reports & Statistics: visits per week, how long patients waited, late visits and AI analyses.
import { isValidObjectId } from 'mongoose';
import { OVERDUE_STATUSES } from '../../constants/rules.js';
import { PRIORITIES } from '../../constants/enums.js';
import { Analysis, Department, ImagingRequest, User, Visit, XrayImage } from '../../models/index.js';
import { ApiError } from '../../utils/ApiError.js';
import { statsPdf } from './stats.pdf.js';

const WEEK_MS = 7 * 24 * 60 * 60_000;

// Weeks start on Monday, in UTC like every date of the API.
function mondayOf(date) {
  const day = new Date(`${date.toISOString().slice(0, 10)}T00:00:00.000Z`);
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day;
}

// When a doctor took the case after the AI result. undefined while nobody has.
const takenAt = ({ prioritySetAt, timeline }) =>
  timeline.find(({ event, at }) => event === 'assigned' && at >= prioritySetAt)?.at;

// From the AI result to the moment a doctor took the case. null while nobody has.
function waitedMinutes(visit) {
  const taken = takenAt(visit);
  return taken ? (taken - visit.prioritySetAt) / 60_000 : null;
}

// The wait ran past dueAt before a doctor took the case, or is still running past it.
function wasOverdue(visit) {
  const taken = takenAt(visit);
  if (taken) return taken > visit.dueAt;
  return OVERDUE_STATUSES.includes(visit.status) && visit.dueAt < new Date();
}

async function findDepartment(id) {
  if (!id) return null;
  const department = isValidObjectId(id) && (await Department.findById(id));
  if (!department) {
    throw ApiError.validation('departmentId is not a department', { departmentId: 'is not a department' });
  }
  return department;
}

// A visit belongs to a department when one of its staff worked on it: opened it, took it,
// ordered the X-ray or uploaded it.
async function workedOnBy(department) {
  const staff = await User.distinct('_id', { department: department._id });
  const [ordered, uploaded] = await Promise.all([
    ImagingRequest.distinct('visitId', { requestedBy: { $in: staff } }),
    XrayImage.distinct('visitId', { uploadedBy: { $in: staff } }),
  ]);
  return [
    { createdBy: { $in: staff } },
    { assignedDoctor: { $in: staff } },
    { _id: { $in: [...ordered, ...uploaded] } },
  ];
}

async function analysisFigures(visits) {
  const finished = await Analysis.find({
    visitId: { $in: visits.map((v) => v._id) },
    status: { $in: ['completed', 'failed'] },
  })
    .select('status startedAt completedAt')
    .lean();
  const completed = finished.filter((a) => a.status === 'completed');
  const timed = completed.filter((a) => a.startedAt && a.completedAt);
  const total = timed.reduce((sum, a) => sum + (a.completedAt - a.startedAt), 0);
  return {
    averageAnalysisSeconds: timed.length ? Math.round(total / timed.length / 1000) : null,
    analysisCompletedPercent: finished.length ? Math.round((completed.length / finished.length) * 100) : null,
  };
}

// `weeks` includes the current one, oldest first. Cancelled visits and visits without a priority
// are not counted.
export async function get(weeks, departmentId) {
  const department = await findDepartment(departmentId);
  const first = new Date(mondayOf(new Date()).getTime() - (weeks - 1) * WEEK_MS);
  const visits = await Visit.find({
    arrivalTime: { $gte: first },
    priority: { $ne: null },
    status: { $ne: 'cancelled' },
    ...(department && { $or: await workedOnBy(department) }),
  })
    .select('arrivalTime status priority prioritySetAt dueAt timeline.event timeline.at')
    .lean();

  const visitsPerWeek = Array.from({ length: weeks }, (_, i) => {
    const start = first.getTime() + i * WEEK_MS;
    const ofWeek = visits.filter((v) => v.arrivalTime >= start && v.arrivalTime < start + WEEK_MS);
    return {
      weekStart: new Date(start).toISOString().slice(0, 10),
      ...Object.fromEntries(PRIORITIES.map((p) => [p, ofWeek.filter((v) => v.priority === p).length])),
    };
  });

  // A priority nobody waited under is left out: 0 would look like "seen at once".
  const averageWaitMinutes = {};
  for (const priority of PRIORITIES) {
    const waits = visits.filter((v) => v.priority === priority).map(waitedMinutes).filter((m) => m !== null);
    if (waits.length) {
      averageWaitMinutes[priority] = Math.round((waits.reduce((a, b) => a + b, 0) / waits.length) * 10) / 10;
    }
  }
  return {
    visitsPerWeek,
    averageWaitMinutes,
    overdueVisits: visits.filter(wasOverdue).length,
    ...(await analysisFigures(visits)),
  };
}

export async function pdf(weeks, departmentId, admin) {
  const department = await findDepartment(departmentId);
  return {
    name: `xora-report-${new Date().toISOString().slice(0, 10)}.pdf`,
    type: 'application/pdf',
    content: await statsPdf(await get(weeks, departmentId), { department, admin }),
  };
}
