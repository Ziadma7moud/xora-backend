import { isValidObjectId } from 'mongoose';
import { OPEN_VISIT_STATUSES } from '../../constants/enums.js';
import { ImagingRequest, Patient, User, Visit } from '../../models/index.js';
import { logActivity } from '../../services/activityLog.js';
import { notifyPatient } from '../../services/patientNotifications.js';
import { toVisit, toVisitSummaries } from '../../services/serializers.js';
import { timelineEvent } from '../../services/visitChanges.js';
import { ApiError } from '../../utils/ApiError.js';
import { paging } from '../../utils/pagination.js';
import { nextVisitCode } from '../../utils/sequence.js';
import { clearAlerts } from '../imaging/alerts.service.js';
import { notify } from '../notifications/notifications.service.js';
import { orderQueue } from '../queue/queue.service.js';

const DAY_MS = 24 * 60 * 60 * 1000;

// A doctor can take a visit for the first exam, or for the review after the AI result.
const WAITING_STATUSES = ['registered', 'waiting_doctor'];

const alreadyOpen = () => ApiError.conflict('Patient already has an open visit');

const invalid = (field, problem) => ApiError.validation(`${field} ${problem}`, { [field]: problem });

function doctorFilter(assignedTo, user) {
  if (assignedTo === 'me') return user._id;
  if (!isValidObjectId(assignedTo)) throw invalid('assignedTo', 'must be "me" or a user id');
  return assignedTo;
}

// "today" or YYYY-MM-DD. Days are in UTC, like every date of the API.
function dayFilter(date) {
  const day = date === 'today' ? new Date().toISOString().slice(0, 10) : date;
  const start = new Date(`${day}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(start.getTime())) {
    throw invalid('date', 'must be "today" or YYYY-MM-DD');
  }
  return { $gte: start, $lt: new Date(start.getTime() + DAY_MS) };
}

export async function list(query, user) {
  const { page, limit, skip } = paging(query);
  const filter = {};
  if (query.status) filter.status = query.status;
  if (query.priority) filter.priority = query.priority;
  if (query.assignedTo) filter.assignedDoctor = doctorFilter(query.assignedTo, user);
  if (query.date) filter.arrivalTime = dayFilter(query.date);

  const [found, total] = await Promise.all([
    Visit.find(filter).sort({ arrivalTime: -1, _id: -1 }).skip(skip).limit(limit),
    Visit.countDocuments(filter),
  ]);
  return { items: await toVisitSummaries(found), meta: { page, limit, total } };
}

// The visit joins the doctor queue as `registered`, with no priority: only the AI sets one.
export async function open(patientId, reasonForVisit, user) {
  if (!reasonForVisit.trim()) throw invalid('reasonForVisit', 'required');
  const patient = await Patient.findById(patientId);
  if (!patient) throw ApiError.notFound('Patient not found');
  if (await Visit.exists({ patient: patient._id, status: { $in: OPEN_VISIT_STATUSES } })) throw alreadyOpen();

  let visit;
  try {
    visit = await Visit.create({
      visitCode: await nextVisitCode(),
      patient: patient._id,
      reasonForVisit,
      createdBy: user._id,
      timeline: [{ event: 'visit_created', label: 'Visit opened at reception', by: user.name }],
    });
  } catch (err) {
    if (err.code === 11000 && err.keyPattern?.patient) throw alreadyOpen();
    throw err;
  }
  await logActivity(user, 'visits', `Opened visit ${visit.visitCode}`);
  await notifyPatient(visit, 'opened');
  return toVisit(visit);
}

// The admin sees where a visit stands, but nothing medical about it.
export async function getDetails(id, role) {
  const visit = await Visit.findById(id);
  if (!visit) throw ApiError.notFound('Visit not found');
  const data = await toVisit(visit, { limitedPatient: ['radiographer', 'admin'].includes(role) });
  if (role !== 'admin') return data;
  return { ...data, reasonForVisit: undefined, priority: null, maxWaitMinutes: null, disposition: null, cancelReason: null };
}

export async function cancel(id, reason, user) {
  if (!reason.trim()) throw invalid('reason', 'required');

  // One step, so a visit that was closed a moment ago cannot be cancelled.
  const visit = await Visit.findOneAndUpdate(
    { _id: id, status: { $in: OPEN_VISIT_STATUSES } },
    {
      $set: { status: 'cancelled', cancelReason: reason.trim() },
      $push: { timeline: { event: 'cancelled', label: 'Visit cancelled', at: new Date(), by: user.name } },
    },
    { returnDocument: 'after' },
  );
  if (visit) {
    await clearAlerts(...(await ImagingRequest.distinct('_id', { visitId: visit._id })));
    await logActivity(user, 'visits', `Cancelled visit ${visit.visitCode}`);
    await notifyPatient(visit, 'cancelled');
    return toVisit(visit);
  }

  if (!(await Visit.exists({ _id: id }))) throw ApiError.notFound('Visit not found');
  throw ApiError.conflict('This visit is already closed');
}

// One step, so two doctors cannot take the same case.
export async function assign(id, user) {
  const { chosen } = await orderQueue();
  const visit = await Visit.findOneAndUpdate(
    { _id: id, status: { $in: WAITING_STATUSES }, assignedDoctor: { $in: [null, user._id] } },
    {
      $set: { status: 'called', assignedDoctor: user._id, ...(chosen?.id === id && { fairnessApplied: true }) },
      // The queue's fairness rule counts these events.
      $push: { timeline: timelineEvent('assigned', 'Doctor took the case', user.name) },
    },
    { returnDocument: 'after' },
  );
  if (!visit) {
    const current = await Visit.findById(id);
    if (!current) throw ApiError.notFound('Visit not found');
    if (current.assignedDoctor && !current.assignedDoctor.equals(user._id)) {
      throw ApiError.conflict('Another doctor already took this case');
    }
    throw ApiError.conflict('This visit is not waiting for a doctor');
  }

  const patient = await Patient.findById(visit.patient);
  await notify(await User.distinct('_id', { role: 'receptionist', status: 'active' }), {
    type: 'visit_stage_changed',
    title: 'Patient called',
    body: `${patient.fullName} was called by the doctor.`,
    link: `/visits/${visit.id}`,
  });
  await notifyPatient(visit, 'called');
  return toVisit(visit);
}

export async function startReview(id, user) {
  const visit = await Visit.findOneAndUpdate(
    { _id: id, status: 'called', assignedDoctor: user._id },
    {
      $set: { status: 'in_review' },
      $push: { timeline: timelineEvent('review_started', 'Review started', user.name) },
    },
    { returnDocument: 'after' },
  );
  if (visit) return toVisit(visit);

  if (!(await Visit.exists({ _id: id }))) throw ApiError.notFound('Visit not found');
  throw ApiError.conflict('Take the case before starting the review');
}
