import { STAFF_ROLES } from '../../constants/enums.js';
import { READY_STATUSES } from '../../constants/rules.js';
import { ActivityLog, Analysis, ImagingRequest, Notification, Patient, User, Visit, XrayImage } from '../../models/index.js';
import {
  toActivityLog,
  toImagingRequests,
  toNotification,
  toPatientSummaries,
} from '../../services/serializers.js';
import { startOfDay } from '../../utils/day.js';
import { ALERT_TYPES } from '../imaging/alerts.service.js';
import { getQueue } from '../queue/queue.service.js';

const RECENT = 5;
const QUEUE_TOP = 5;
const RECENT_ACTIVITY = 10;

export async function reception() {
  const todaySince = startOfDay();
  const [recent, queue, registeredToday] = await Promise.all([
    Patient.find().sort({ createdAt: -1, _id: -1 }).limit(RECENT),
    getQueue(),
    Patient.countDocuments({ createdAt: { $gte: todaySince } }),
  ]);
  return {
    recentRegistrations: await toPatientSummaries(recent),
    queueCounts: queue.counts,
    todaySince,
    registeredToday,
  };
}

// From the start of the AI call to its result, over the analyses completed today. A retried
// analysis counts from its last attempt.
async function averageAnalysisSeconds() {
  const [today] = await Analysis.aggregate([
    { $match: { status: 'completed', completedAt: { $gte: startOfDay() } } },
    { $group: { _id: null, ms: { $avg: { $subtract: ['$completedAt', '$startedAt'] } } } },
  ]);
  return today ? Math.round(today.ms / 1000) : null;
}

// Requests with an upload today, the newest upload first.
async function uploadedToday() {
  const uploads = await XrayImage.aggregate([
    { $match: { uploadedAt: { $gte: startOfDay() } } },
    { $group: { _id: '$imagingRequestId', last: { $max: '$uploadedAt' } } },
    { $sort: { last: -1 } },
  ]);
  const requests = await ImagingRequest.find({ _id: { $in: uploads.map((u) => u._id) } });
  const byId = new Map(requests.map((r) => [r.id, r]));
  return uploads.map((u) => byId.get(String(u._id))).filter(Boolean);
}

export async function radiology(user) {
  const cancelled = await Visit.distinct('_id', { status: 'cancelled' });
  const [pending, uploads, alerts, average] = await Promise.all([
    ImagingRequest.longestWaiting({ status: { $in: ['pending', 'verified'] }, visitId: { $nin: cancelled } }),
    uploadedToday(),
    // "Upload alerts": unread problems with an imaging request (interrupted upload, overdue
    // request, failed AI).
    Notification.find({ user: user._id, read: false, type: { $in: ALERT_TYPES }, link: /^\/imaging-requests\// })
      .sort({ createdAt: -1 }),
    averageAnalysisSeconds(),
  ]);
  return {
    averageAnalysisSeconds: average,
    pendingRequests: await toImagingRequests(pending),
    recentUploads: await toImagingRequests(uploads),
    alerts: alerts.map(toNotification),
  };
}

export async function doctor() {
  const [queue, ready] = await Promise.all([
    getQueue('ready'),
    Visit.distinct('_id', { status: { $in: READY_STATUSES } }),
  ]);
  // X-rays to review in a case that is still open. After an AI failure the doctor reads them alone.
  const reviews = await ImagingRequest.find({ status: { $in: ['analyzed', 'failed'] }, visitId: { $in: ready } })
    .sort({ requestedAt: 1, _id: 1 });
  return {
    queueTop: queue.items.slice(0, QUEUE_TOP),
    readyForReview: queue.counts.ready,
    pendingReviews: await toImagingRequests(reviews),
  };
}

export async function admin(user) {
  const [alerts, counts, activity] = await Promise.all([
    Notification.find({ user: user._id, read: false }).sort({ createdAt: -1, _id: -1 }).limit(RECENT),
    User.aggregate([{ $match: { status: 'active' } }, { $group: { _id: '$role', count: { $sum: 1 } } }]),
    ActivityLog.find().sort({ at: -1, _id: -1 }).limit(RECENT_ACTIVITY).populate('user'),
  ]);
  const countOf = (role) => counts.find((c) => c._id === role)?.count ?? 0;
  return {
    alerts: alerts.map(toNotification),
    staffByRole: Object.fromEntries(STAFF_ROLES.map((role) => [role, countOf(role)])),
    recentActivity: activity.map(toActivityLog),
    lockedAccounts: await User.countDocuments({ lockedUntil: { $gt: new Date() } }),
  };
}
