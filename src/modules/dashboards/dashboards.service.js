import { STAFF_ROLES } from '../../constants/enums.js';
import { READY_STATUSES } from '../../constants/rules.js';
import { ActivityLog, ImagingRequest, Notification, Patient, User, Visit, XrayImage } from '../../models/index.js';
import {
  toActivityLog,
  toImagingRequests,
  toNotification,
  toPatientSummaries,
} from '../../services/serializers.js';
import { ALERT_TYPES } from '../imaging/alerts.service.js';
import { getQueue } from '../queue/queue.service.js';

const RECENT = 5;
const QUEUE_TOP = 5;
const RECENT_ACTIVITY = 10;

export async function reception() {
  const [recent, queue] = await Promise.all([
    Patient.find().sort({ createdAt: -1, _id: -1 }).limit(RECENT),
    getQueue(),
  ]);
  return { recentRegistrations: await toPatientSummaries(recent), queueCounts: queue.counts };
}

// Requests with an upload today (UTC), the newest upload first.
async function uploadedToday() {
  const midnight = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);
  const uploads = await XrayImage.aggregate([
    { $match: { uploadedAt: { $gte: midnight } } },
    { $group: { _id: '$imagingRequestId', last: { $max: '$uploadedAt' } } },
    { $sort: { last: -1 } },
  ]);
  const requests = await ImagingRequest.find({ _id: { $in: uploads.map((u) => u._id) } });
  const byId = new Map(requests.map((r) => [r.id, r]));
  return uploads.map((u) => byId.get(String(u._id))).filter(Boolean);
}

export async function radiology(user) {
  const cancelled = await Visit.distinct('_id', { status: 'cancelled' });
  const [pending, uploads, alerts] = await Promise.all([
    ImagingRequest.find({ status: { $in: ['pending', 'verified'] }, visitId: { $nin: cancelled } })
      .sort({ requestedAt: 1, _id: 1 }),
    uploadedToday(),
    // "Upload alerts": unread problems with an imaging request (interrupted upload, overdue
    // request, failed AI).
    Notification.find({ user: user._id, read: false, type: { $in: ALERT_TYPES }, link: /^\/imaging-requests\// })
      .sort({ createdAt: -1 }),
  ]);
  return {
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
  // Analyzed X-rays whose case is still open.
  const reviews = await ImagingRequest.find({ status: 'analyzed', visitId: { $in: ready } })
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
  };
}
