// The "Upload alerts" of the radiology dashboard. Each alert is a notification that links to its
// imaging request; closing it on screen marks it as read.
import { CLOSED_VISIT_STATUSES } from '../../constants/enums.js';
import { IMAGING_OVERDUE_MINUTES } from '../../constants/rules.js';
import { ImagingRequest, Notification, Patient, User, Visit } from '../../models/index.js';
import { notify } from '../notifications/notifications.service.js';

export const ALERT_TYPES = ['system', 'analysis_failed'];

const linkTo = (requestId) => `/imaging-requests/${requestId}`;

// An upload the server could not save.
export async function alertUploadFailed(request, fileName, user) {
  const patient = await Patient.findById(request.patient);
  await notify([user._id], {
    type: 'system',
    title: 'Upload interrupted',
    body: `${fileName} for ${patient.fullName} was not saved. Retry the upload.`,
    link: linkTo(request._id),
  });
}

// The problem is gone (images in, retry started, visit cancelled), so the alerts are too.
export async function clearAlerts(...requestIds) {
  await Notification.updateMany(
    { link: { $in: requestIds.map(linkTo) }, type: { $in: ALERT_TYPES }, read: false },
    { read: true },
  );
}

// An X-ray nobody has uploaded in time. The radiographers are told once.
export async function flagOverdueImaging(now = new Date()) {
  const closed = await Visit.distinct('_id', { status: { $in: CLOSED_VISIT_STATUSES } });
  const late = await ImagingRequest.find({
    status: { $in: ['pending', 'verified'] },
    ...ImagingRequest.waitingSince(new Date(now.getTime() - IMAGING_OVERDUE_MINUTES * 60_000)),
    overdueAt: null,
    holdAt: null, // on hold: radiology is waiting for the record to be fixed
    visitId: { $nin: closed },
  }).populate(['patient', 'visitId']);
  if (!late.length) return;
  const radiographers = await User.distinct('_id', { role: 'radiographer', status: 'active' });

  for (const request of late) {
    const { modifiedCount } = await ImagingRequest.updateOne(
      { _id: request._id, overdueAt: null },
      { overdueAt: now },
    );
    if (!modifiedCount) continue;
    await notify(radiographers, {
      type: 'system',
      title: 'Imaging request overdue',
      body: `${request.exam} for ${request.patient.fullName} · ${request.visitId.visitCode} has waited more than ${IMAGING_OVERDUE_MINUTES} minutes.`,
      link: linkTo(request._id),
    });
  }
}
