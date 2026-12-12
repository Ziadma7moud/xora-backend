// The AI step: runs in the background after the last view is uploaded, and on retry.
import { CLOSED_VISIT_STATUSES } from '../../constants/enums.js';
import { AI_UNAVAILABLE_PRIORITY, WAIT_MINUTES, priorityFor } from '../../constants/rules.js';
import { Analysis, ImagingRequest, Settings, User, Visit, XrayImage } from '../../models/index.js';
import { logActivity } from '../../services/activityLog.js';
import { AiError, predict } from '../../services/aiClient.js';
import { notifyPatient } from '../../services/patientNotifications.js';
import { toAnalysis } from '../../services/serializers.js';
import { keyOf, storage } from '../../services/storage.js';
import { ApiError } from '../../utils/ApiError.js';
import { withLock } from '../../utils/lock.js';
import { notify } from '../notifications/notifications.service.js';
import { clearAlerts } from './alerts.service.js';
import { assertNotTaken, saveVisit, timelineEvent } from '../../services/visitChanges.js';

const aiSettings = async () => ((await Settings.findOne({ key: 'global' })) ?? new Settings()).ai;

// With a doctor, or waiting for one: every open visit that has been through the AI.
const ANALYSED_STATUSES = ['ai_processing', 'waiting_doctor', 'called', 'in_review'];

// The visit (back) in the doctor queue with a fresh waiting time.
const queued = (priority, analysis, now) => ({
  status: 'waiting_doctor',
  priority,
  priorityAnalysis: analysis._id,
  prioritySetAt: now,
  dueAt: new Date(now.getTime() + WAIT_MINUTES[priority] * 60_000),
  maxWaitMinutes: WAIT_MINUTES[priority],
  overdueAt: null,
});

const withoutAi = (analysis) => ({
  ...queued(AI_UNAVAILABLE_PRIORITY, analysis, new Date()),
  aiUnavailable: true,
  assignedDoctor: null,
});

// A new upload starts from a clean record. Call inside the request's lock.
export async function startAnalysis(request, visit, user) {
  visit.status = 'ai_processing';
  visit.timeline.push(timelineEvent('xray_uploaded', 'X-ray uploaded by radiology', user.name));
  await saveVisit(visit, ['waiting_xray', 'ai_processing', 'waiting_doctor']);

  await Analysis.deleteMany({ imagingRequestId: request._id });
  const analysis = await Analysis.create({
    imagingRequestId: request._id,
    visitId: visit._id,
    status: 'processing',
    attempts: 1,
    startedAt: new Date(),
  });
  request.status = 'uploaded';
  await request.save();
  await clearAlerts(request._id);
  runInBackground(analysis);
}

function runInBackground(analysis) {
  run(analysis.id, analysis.imagingRequestId).catch((err) => {
    // The analysis stays `processing` and runs again when the server restarts.
    console.error(`Analysis ${analysis.id} could not be saved`, err);
  });
}

async function run(analysisId, requestId) {
  let images = [];
  let result;
  let failure;
  try {
    images = await XrayImage.find({ imagingRequestId: requestId }).sort({ uploadedAt: 1 });
    const files = await Promise.all(
      images.map(async ({ fileUrl, fileName, mimeType, view }) => ({
        buffer: await storage.read(keyOf(fileUrl)),
        fileName,
        mimeType,
        view,
      })),
    );
    const { retries } = await aiSettings();
    for (let call = 0; call <= retries && !result; call += 1) {
      try {
        result = await predict(files);
      } catch (err) {
        failure = err;
      }
    }
  } catch (err) {
    failure = err;
  }
  if (!result) console.error(`Analysis ${analysisId} failed:`, failure.message);

  await withLock(requestId, async () => {
    // Gone when a view was replaced while the AI was working: that upload has its own run.
    const analysis = await Analysis.findOne({ _id: analysisId, status: 'processing' });
    if (!analysis) return;
    const request = await ImagingRequest.findById(requestId).populate('patient');
    // The doctor may be writing in the case, or completing it.
    await withLock(analysis.visitId, async () => {
      const visit = await Visit.findById(analysis.visitId);
      if (result) await complete(analysis, request, visit, result, images);
      else await fail(analysis, request, visit, failure);
    });
  });
}

// Boxes come per view; we store them with the id of that view's image.
function boxesOf(results, images) {
  const isFraction = (n) => Number.isFinite(n) && n >= 0 && n <= 1;
  return results.flatMap(({ view, boxes = [] }) => {
    const image = images.find((i) => i.view === view);
    if (!image) return [];
    return boxes
      .filter(({ x, y, w, h, score }) => [x, y, w, h, score].every(isFraction))
      .map(({ x, y, w, h, score }) => ({ imageId: image._id, x, y, w, h, score }));
  });
}

// The doctor who ordered the X-ray, and the one who has the case now.
const doctorsOf = (request, visit) => [
  ...new Map([request.requestedBy, visit.assignedDoctor].filter(Boolean).map((id) => [String(id), id])).values(),
];

// The analysis is saved last: once it reads `completed`, everything else is already in place.
async function complete(analysis, request, visit, result, images) {
  const now = new Date();
  analysis.set({
    status: 'completed',
    suspicion: Math.round(result.suspicion),
    region: result.region ?? null,
    boxes: boxesOf(result.results, images),
    modelName: result.model,
    modelVersion: result.version,
    completedAt: now,
    error: null,
  });
  request.status = 'analyzed';
  await request.save();

  // A visit closed in the meantime stays as it is.
  if (ANALYSED_STATUSES.includes(visit.status)) {
    const first = visit.status === 'ai_processing';
    const priority = priorityFor(analysis.suspicion);
    if (first || visit.status === 'waiting_doctor') {
      visit.set(queued(priority, analysis, now));
      // The case goes back to the queue; a doctor takes it again for the review.
      visit.assignedDoctor = null;
    } else {
      // A doctor retried the AI and kept the case: the wait is over, so its times stay.
      visit.set({ priority, priorityAnalysis: analysis._id });
    }
    visit.aiUnavailable = false;
    visit.timeline.push(timelineEvent('ai_completed', 'Priority assigned'));
    await saveVisit(visit, ANALYSED_STATUSES);
    await notify(doctorsOf(request, visit), {
      type: 'analysis_completed',
      title: 'AI analysis ready',
      body: `AI results for ${request.patient.fullName}’s ${request.exam} are ready for your review.`,
      link: `/cases/${visit.id}`,
    });
    if (first) await notifyPatient(visit, 'waiting_doctor');
  }
  await logActivity(null, 'imaging', `AI result received for visit ${visit.visitCode}`);
  await analysis.save();
}

// The AI must not block the doctor: the patient enters the queue with the default priority, marked
// "AI unavailable". A retry that fails again changes nothing.
async function fail(analysis, request, visit, failure) {
  request.status = 'failed';
  await request.save();

  if (ANALYSED_STATUSES.includes(visit.status)) {
    const first = visit.status === 'ai_processing';
    if (first) visit.set(withoutAi(analysis));
    visit.timeline.push(timelineEvent('ai_failed', 'AI analysis failed'));
    await saveVisit(visit, ANALYSED_STATUSES);
    if (first) await notifyPatient(visit, 'waiting_doctor');

    const message = {
      type: 'analysis_failed',
      title: 'AI analysis failed',
      body: `${request.patient.fullName} · ${visit.visitCode}: the AI analysis could not be completed.`,
    };
    const uploaders = await XrayImage.distinct('uploadedBy', { imagingRequestId: request._id });
    await notify(uploaders, { ...message, link: `/imaging-requests/${request.id}` });
    await notify(doctorsOf(request, visit), {
      ...message,
      body: `${message.body} Retry it, or review the X-ray yourself.`,
      link: `/cases/${visit.id}`,
    });
    if ((await aiSettings()).escalateToAdmins) {
      // No patient name: the admin may not see patient data.
      await notify(await User.distinct('_id', { role: 'admin', status: 'active' }), {
        ...message,
        body: `${visit.visitCode}: the AI analysis could not be completed.`,
      });
    }
  }
  await logActivity(null, 'imaging', `AI analysis failed for visit ${visit.visitCode}`, 'failed');

  // Only our own AI messages are shown to staff; anything else may hold server details.
  analysis.set({
    status: 'failed',
    error: failure instanceof AiError ? failure.message : 'The analysis could not be completed',
  });
  await analysis.save();
}

async function findByRequest(requestId) {
  if (!(await ImagingRequest.exists({ _id: requestId }))) throw ApiError.notFound('Imaging request not found');
  const analysis = await Analysis.findOne({ imagingRequestId: requestId });
  if (!analysis) throw ApiError.notFound('This request has no analysis yet');
  return analysis;
}

export async function getForRequest(requestId) {
  return toAnalysis(await findByRequest(requestId));
}

export async function getForVisit(visitId) {
  if (!(await Visit.exists({ _id: visitId }))) throw ApiError.notFound('Visit not found');
  const analysis = await Analysis.findOne({ visitId }).sort({ startedAt: -1 });
  if (!analysis) throw ApiError.notFound('This visit has no analysis yet');
  return toAnalysis(analysis);
}

export function retry(requestId, user) {
  return withLock(requestId, async () => {
    const analysis = await findByRequest(requestId);
    if (analysis.status !== 'failed') throw ApiError.conflict('Only a failed analysis can be retried');
    const visit = await Visit.findById(analysis.visitId);
    if (!ANALYSED_STATUSES.includes(visit.status)) throw ApiError.conflict('This visit is already closed');
    const byDoctor = user.role === 'doctor';
    if (byDoctor) assertNotTaken(visit, user);

    analysis.set({
      status: 'processing',
      attempts: analysis.attempts + 1,
      startedAt: new Date(),
      error: null,
      escalatedAt: null,
      escalationReason: null,
    });
    await analysis.save();
    await ImagingRequest.updateOne({ _id: analysis.imagingRequestId }, { status: 'uploaded' });
    await clearAlerts(analysis.imagingRequestId);
    await logActivity(user, 'imaging', `Retried the AI analysis of visit ${visit.visitCode}`);
    if (byDoctor) {
      const request = await ImagingRequest.findById(requestId).populate('patient');
      await notify(await XrayImage.distinct('uploadedBy', { imagingRequestId: request._id }), {
        type: 'visit_stage_changed',
        title: 'AI analysis requested',
        body: `${user.name} asked for a new AI analysis of the ${request.exam} for ${request.patient.fullName} · ${visit.visitCode}.`,
        link: `/imaging-requests/${request.id}`,
      });
    }
    const data = toAnalysis(analysis);
    runInBackground(analysis);
    return data;
  });
}

// The radiographer gives up on a failed analysis and hands it to the doctor and the admin.
export function escalate(requestId, reason, user) {
  const why = reason.trim();
  if (!why) throw ApiError.validation('reason required', { reason: 'required' });
  return withLock(requestId, async () => {
    const analysis = await findByRequest(requestId);
    if (analysis.status !== 'failed') throw ApiError.conflict('Only a failed analysis can be escalated');
    const visit = await Visit.findById(analysis.visitId);
    if (CLOSED_VISIT_STATUSES.includes(visit.status)) throw ApiError.conflict('This visit is already closed');
    if (analysis.escalatedAt) return toAnalysis(analysis);

    analysis.set({ escalatedAt: new Date(), escalationReason: why });
    await analysis.save();

    const request = await ImagingRequest.findById(requestId).populate('patient');
    const message = { type: 'analysis_failed', title: 'AI analysis escalated' };
    const said = `radiology escalated the failed AI analysis. Reason: ${why}`;
    await notify([request.requestedBy], {
      ...message,
      body: `${request.patient.fullName} · ${visit.visitCode}: ${said}`,
      link: `/cases/${visit.id}`,
    });
    // No patient name: the admin may not see patient data.
    await notify(await User.distinct('_id', { role: 'admin', status: 'active' }), {
      ...message,
      body: `${visit.visitCode}: ${said}`,
    });
    await logActivity(user, 'imaging', `Escalated the failed AI analysis of visit ${visit.visitCode}`);
    return toAnalysis(analysis);
  });
}

// Called once at startup.
export async function resumeAnalyses() {
  // Visits that a failed analysis left waiting before "AI unavailable" existed.
  for (const analysis of await Analysis.find({ status: 'failed' })) {
    const visit = await Visit.findOne({ _id: analysis.visitId, status: 'ai_processing' });
    if (visit) await visit.set(withoutAi(analysis)).save();
  }
  for (const analysis of await Analysis.find({ status: 'processing' })) runInBackground(analysis);
}
