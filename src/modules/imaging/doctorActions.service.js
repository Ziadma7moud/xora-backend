// What the doctor can ask radiology for after the X-ray was ordered. A retry of the AI is in
// analysis.service.js.
import { Analysis, Diagnosis, Patient, User } from '../../models/index.js';
import { logActivity } from '../../services/activityLog.js';
import { notifyPatient } from '../../services/patientNotifications.js';
import { assertNotTaken, saveVisit, timelineEvent } from '../../services/visitChanges.js';
import { ApiError } from '../../utils/ApiError.js';
import { withLock } from '../../utils/lock.js';
import { notify } from '../notifications/notifications.service.js';
import { clearAlerts } from './alerts.service.js';
import { findOpenVisit, findRequest, invalid, toData } from './imaging.service.js';

// The X-ray is in, and the visit has not been closed.
const RETAKE_STATUSES = ['ai_processing', 'waiting_doctor', 'called', 'in_review'];

async function tellRadiology(request, visit, title, text) {
  const patient = await Patient.findById(request.patient);
  await notify(await User.distinct('_id', { role: 'radiographer', status: 'active' }), {
    type: 'system',
    title,
    body: `${request.exam} for ${patient.fullName} · ${visit.visitCode}: ${text}`,
    link: `/imaging-requests/${request.id}`,
  });
}

// One reminder per upload round: asking again sends nothing.
export function notifyRadiology(id, user) {
  return withLock(id, async () => {
    const request = await findRequest(id);
    if (!['pending', 'verified'].includes(request.status)) {
      throw ApiError.conflict('The X-ray is already uploaded');
    }
    const visit = await findOpenVisit(request.visitId);
    assertNotTaken(visit, user);
    if (request.remindedAt) return toData(request);

    request.remindedAt = new Date();
    await request.save();
    await tellRadiology(request, visit, 'X-ray reminder', `${user.name} is waiting for the images.`);
    await logActivity(user, 'imaging', `Reminded radiology about the X-ray of visit ${visit.visitCode}`);
    return toData(request);
  });
}

// The chosen views go back to radiology. The old images stay until the new ones replace them, but
// the AI result and its priority belonged to those images, so they go now.
export function requestNewImage(id, { views, reason }, user) {
  const why = reason.trim();
  if (!why) throw invalid('reason', 'required');
  if (new Set(views).size !== views.length) throw invalid('views', 'must not repeat a view');
  return withLock(id, async () => {
    const request = await findRequest(id);
    if (!views.every((view) => request.views.includes(view))) {
      throw invalid('views', 'invalid', 'This view was not requested');
    }
    if (['pending', 'verified'].includes(request.status)) {
      throw ApiError.conflict('Radiology has not uploaded this X-ray yet');
    }
    const visit = await findOpenVisit(request.visitId);
    assertNotTaken(visit, user);

    visit.set({
      status: 'waiting_xray',
      assignedDoctor: user._id,
      priority: null,
      priorityAnalysis: null,
      prioritySetAt: null,
      dueAt: null,
      maxWaitMinutes: null,
      aiUnavailable: false,
      fairnessApplied: false,
      overdueAt: null,
    });
    visit.timeline.push(timelineEvent('xray_requested', 'New X-ray image requested', user.name));
    await saveVisit(visit, RETAKE_STATUSES);

    // An analysis that is still running finds its record gone and stops.
    await Analysis.deleteMany({ imagingRequestId: request._id });
    await Diagnosis.updateMany({ visitId: visit._id }, { aiComparison: null });
    request.set({
      status: 'pending', // the patient comes back, so the identity is checked again
      verifiedBy: null,
      verifiedAt: null,
      overdueAt: null,
      remindedAt: null,
      retakeViews: views,
      retakeReason: why,
      retakeAt: new Date(),
      retakeBy: user._id,
    });
    await request.save();

    await clearAlerts(request._id); // e.g. the failed analysis of the old images
    await tellRadiology(
      request,
      visit,
      'New image requested',
      `${user.name} asked for a new ${views.join(' and ')} view. Reason: ${why}`,
    );
    await notifyPatient(visit, 'xray_requested');
    // No reason here: it is free text, and the admin reads this log.
    await logActivity(user, 'imaging', `Requested a new ${views.join(' and ')} image for visit ${visit.visitCode}`);
    return toData(request);
  });
}
