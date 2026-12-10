import { isValidObjectId } from 'mongoose';
import { OPEN_VISIT_STATUSES } from '../../constants/enums.js';
import { Patient, Visit } from '../../models/index.js';
import { toVisit, toVisitSummaries } from '../../services/serializers.js';
import { ApiError } from '../../utils/ApiError.js';
import { paging } from '../../utils/pagination.js';
import { nextVisitCode } from '../../utils/sequence.js';

const DAY_MS = 24 * 60 * 60 * 1000;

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

  try {
    const visit = await Visit.create({
      visitCode: await nextVisitCode(),
      patient: patient._id,
      reasonForVisit,
      createdBy: user._id,
      timeline: [{ event: 'visit_created', label: 'Visit opened at reception', by: user.name }],
    });
    return await toVisit(visit);
  } catch (err) {
    if (err.code === 11000 && err.keyPattern?.patient) throw alreadyOpen();
    throw err;
  }
}

export async function getDetails(id, role) {
  const visit = await Visit.findById(id);
  if (!visit) throw ApiError.notFound('Visit not found');
  return toVisit(visit, { limitedPatient: role === 'radiographer' });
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
  if (visit) return toVisit(visit);

  if (!(await Visit.exists({ _id: id }))) throw ApiError.notFound('Visit not found');
  throw ApiError.conflict('This visit is already closed');
}
