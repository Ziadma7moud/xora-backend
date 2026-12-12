// The X-ray from the doctor's order to the uploaded images.
import { randomBytes } from 'node:crypto';
import { CLOSED_VISIT_STATUSES } from '../../constants/enums.js';
import { ImagingRequest, Patient, User, Visit, XrayImage } from '../../models/index.js';
import { logActivity } from '../../services/activityLog.js';
import { notifyPatient } from '../../services/patientNotifications.js';
import { toImagingRequests, toXrayImages } from '../../services/serializers.js';
import { keyOf, storage, storedPath } from '../../services/storage.js';
import { ApiError } from '../../utils/ApiError.js';
import { withLock } from '../../utils/lock.js';
import { paging } from '../../utils/pagination.js';
import { notify } from '../notifications/notifications.service.js';
import { alertUploadFailed } from './alerts.service.js';
import { startAnalysis } from './analysis.service.js';
import { saveVisit, timelineEvent } from '../../services/visitChanges.js';

// The doctor can order an X-ray during the first exam only.
const FIRST_EXAM_STATUSES = ['registered', 'called', 'in_review'];

// A view can be replaced after the AI started, until a doctor takes the case for review.
const REPLACEABLE_STATUSES = ['ai_processing', 'waiting_doctor'];

export const invalid = (field, problem, message = `${field} ${problem}`) =>
  ApiError.validation(message, { [field]: problem });

export async function findRequest(id) {
  const request = await ImagingRequest.findById(id);
  if (!request) throw ApiError.notFound('Imaging request not found');
  return request;
}

export async function findOpenVisit(id) {
  const visit = await Visit.findById(id);
  if (CLOSED_VISIT_STATUSES.includes(visit.status)) throw ApiError.conflict('This visit is already closed');
  return visit;
}

export async function toData(request) {
  const [data] = await toImagingRequests([request]);
  return data;
}

export async function order(visitId, input, user) {
  const required = (field) => {
    const value = input[field].trim();
    if (!value) throw invalid(field, 'required');
    return value;
  };
  const exam = required('exam');
  const bodyPart = required('bodyPart');
  const { side, views, clinicalNote, positioningNote } = input;
  if (new Set(views).size !== views.length) throw invalid('views', 'must not repeat a view');

  // One step, so the same visit cannot be ordered twice at once.
  const visit = await Visit.findOneAndUpdate(
    {
      _id: visitId,
      status: { $in: FIRST_EXAM_STATUSES },
      priority: null,
      assignedDoctor: { $in: [null, user._id] },
    },
    {
      $set: { status: 'waiting_xray', assignedDoctor: user._id },
      $push: { timeline: timelineEvent('xray_requested', 'X-ray requested', user.name) },
    },
    { returnDocument: 'after' },
  );
  if (!visit) {
    const current = await Visit.findById(visitId);
    if (!current) throw ApiError.notFound('Visit not found');
    if (current.priority) throw ApiError.conflict('This visit already has an AI result');
    throw ApiError.conflict('An X-ray can only be ordered during the first exam');
  }

  const request = await ImagingRequest.create({
    visitId: visit._id,
    patient: visit.patient,
    exam,
    bodyPart,
    side,
    views,
    clinicalNote,
    positioningNote,
    requestedBy: user._id,
  });

  const patient = await Patient.findById(visit.patient);
  await notify(await User.distinct('_id', { role: 'radiographer', status: 'active' }), {
    type: 'xray_requested',
    title: 'New imaging request',
    body: `${user.name} requested a ${exam} for ${patient.fullName} · ${visit.visitCode}.`,
    link: `/imaging-requests/${request.id}`,
  });
  await notifyPatient(visit, 'xray_requested');
  return toData(request);
}

// Longest waiting first. The work list leaves out cancelled visits and cases completed
// without the AI (a retry is of no use any more); the history (uploadedBy=me) keeps them, because
// the upload did happen.
export async function list(query, user) {
  const { page, limit, skip } = paging(query);
  const filter = {};
  if (query.status) filter.status = query.status;
  if (query.uploadedBy) {
    if (query.uploadedBy !== 'me') throw invalid('uploadedBy', 'must be "me"', 'uploadedBy must be "me"');
    filter._id = { $in: await XrayImage.distinct('imagingRequestId', { uploadedBy: user._id }) };
  } else {
    filter.visitId = {
      $nin: await Visit.distinct('_id', {
        $or: [{ status: 'cancelled' }, { status: 'completed', aiUnavailable: true }],
      }),
    };
  }

  const [found, total] = await Promise.all([
    ImagingRequest.longestWaiting(filter, { skip, limit }),
    ImagingRequest.countDocuments(filter),
  ]);
  return { items: await toImagingRequests(found), meta: { page, limit, total } };
}

export async function getDetails(id) {
  return toData(await findRequest(id));
}

const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function verify(id, input, user) {
  return withLock(id, async () => {
    const request = await findRequest(id);
    if (!['pending', 'verified'].includes(request.status)) {
      throw ApiError.conflict('The X-ray is already uploaded');
    }
    const visit = await findOpenVisit(request.visitId);
    const patient = await Patient.findById(request.patient);
    if (
      input.dateOfBirth !== patient.dateOfBirth ||
      !same(input.visitCode, visit.visitCode) ||
      !same(input.bodyPart, request.bodyPart)
    ) {
      throw ApiError.conflict('The details do not match this request');
    }
    // The details match now, so a reported mismatch is resolved.
    request.set({
      status: 'verified',
      verifiedBy: user._id,
      verifiedAt: new Date(),
      holdReason: null,
      holdAt: null,
      holdBy: null,
    });
    await request.save();
    return toData(request);
  });
}

// The patient in front of the radiographer is not the one on the request. It waits, unverified,
// until the record is sorted out and verify succeeds.
export function reportMismatch(id, reason, user) {
  const why = reason.trim();
  if (!why) throw invalid('reason', 'required');
  return withLock(id, async () => {
    const request = await findRequest(id);
    if (!['pending', 'verified'].includes(request.status)) {
      throw ApiError.conflict('The X-ray is already uploaded');
    }
    const visit = await findOpenVisit(request.visitId);
    if (request.holdAt) return toData(request);

    request.set({
      status: 'pending',
      verifiedBy: null,
      verifiedAt: null,
      holdReason: why,
      holdAt: new Date(),
      holdBy: user._id,
    });
    await request.save();

    const patient = await Patient.findById(request.patient);
    const message = {
      type: 'system',
      title: 'Identity mismatch reported',
      body: `${patient.fullName} · ${visit.visitCode}: radiology paused the imaging request. Reason: ${why}`,
    };
    const receptionists = await User.distinct('_id', { role: 'receptionist', status: 'active' });
    await notify(receptionists, { ...message, link: `/visits/${visit.id}` });
    await notify([request.requestedBy], { ...message, link: `/cases/${visit.id}` });
    // No reason here: it is free text, and the admin reads this log.
    await logActivity(user, 'imaging', `Reported an identity mismatch on visit ${visit.visitCode}`);
    return toData(request);
  });
}

// By the first bytes of the file: the type the browser claims is not proof.
function imageType(buffer) {
  if (buffer.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) {
    return { mimeType: 'image/jpeg', extension: 'jpg' };
  }
  if (buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) {
    return { mimeType: 'image/png', extension: 'png' };
  }
  return null;
}

// xrays/ER-2026-00418/wrist_left_ap_1f9c2b7a.jpg
function storageKey(request, visitCode, view, extension) {
  const part = request.exam.replace(/ x-ray$/i, '');
  const name = [part, request.side === 'none' ? '' : request.side, view]
    .join(' ')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 60);
  return `xrays/${visitCode}/${name}_${randomBytes(4).toString('hex')}.${extension}`;
}

export function upload(id, file, { view, side, technicianNote }, user) {
  return withLock(id, async () => {
    const request = await findRequest(id);
    const visit = await findOpenVisit(request.visitId);
    const statusBefore = visit.status;
    if (request.status === 'pending') throw ApiError.conflict('Verify the patient first');
    if (!file) throw invalid('image', 'required');
    if (!request.views.includes(view)) throw invalid('view', 'invalid', 'This view was not requested');
    const replacing = request.status !== 'verified';
    if (replacing && !REPLACEABLE_STATUSES.includes(visit.status)) {
      throw ApiError.conflict('The doctor already started the review');
    }
    const type = imageType(file.buffer);
    if (!type) throw invalid('image', 'type', 'Only JPG or PNG images are accepted');

    // The old result belongs to the old image, so the priority it set goes too.
    if (replacing) {
      visit.set({
        status: 'ai_processing',
        priority: null,
        priorityAnalysis: null,
        prioritySetAt: null,
        dueAt: null,
        maxWaitMinutes: null,
        aiUnavailable: false,
        fairnessApplied: false,
        overdueAt: null,
      });
      await saveVisit(visit, REPLACEABLE_STATUSES);
    }

    const key = storageKey(request, visit.visitCode, view, type.extension);
    let image;
    try {
      await storage.save(key, file.buffer);
      // A second upload of a view replaces the first.
      const old = await XrayImage.findOneAndDelete({ imagingRequestId: request._id, view });
      image = await XrayImage.create({
        imagingRequestId: request._id,
        visitId: visit._id,
        patient: request.patient,
        view,
        fileUrl: storedPath(key),
        fileName: file.originalname,
        mimeType: type.mimeType,
        sizeBytes: file.size,
        uploadedBy: user._id,
        side,
        technicianNote: technicianNote?.trim() || undefined,
      });
      if (old) await storage.remove(keyOf(old.fileUrl));
    } catch (err) {
      await alertUploadFailed(request, file.originalname, user);
      throw err;
    }
    await logActivity(user, 'imaging', `Uploaded the ${view} X-ray of visit ${visit.visitCode}`);

    const uploaded = await XrayImage.distinct('view', { imagingRequestId: request._id });
    if (request.retakeViews.includes(view)) {
      request.retakeViews = request.retakeViews.filter((v) => v !== view);
      if (!request.retakeViews.length) request.set({ retakeReason: null, retakeAt: null, retakeBy: null });
      await request.save();
    }
    const complete = !request.retakeViews.length && request.views.every((v) => uploaded.includes(v));
    if (complete) await startAnalysis(request, visit, user);
    // Also true when a replaced image sends a waiting patient back to the analysis.
    if (visit.status === 'ai_processing' && statusBefore !== 'ai_processing') {
      await notifyPatient(visit, 'under_analysis');
    }

    const [data] = await toXrayImages([image]);
    return data;
  });
}

async function findImage(id) {
  const image = await XrayImage.findById(id);
  if (!image) throw ApiError.notFound('Image not found');
  return image;
}

export async function markReviewed(id, reviewedByDoctor) {
  const image = await findImage(id);
  image.reviewedByDoctor = reviewedByDoctor;
  await image.save();
  const [data] = await toXrayImages([image]);
  return data;
}

export async function remove(id) {
  const { imagingRequestId } = await findImage(id);
  await withLock(imagingRequestId, async () => {
    const image = await findImage(id);
    const request = await findRequest(imagingRequestId);
    await findOpenVisit(request.visitId);
    if (request.status !== 'verified') throw ApiError.conflict('The analysis already started');
    await image.deleteOne();
    await storage.remove(keyOf(image.fileUrl));
  });
}

export async function visitImages(visitId) {
  if (!(await Visit.exists({ _id: visitId }))) throw ApiError.notFound('Visit not found');
  return toXrayImages(await XrayImage.find({ visitId }).sort({ uploadedAt: 1, _id: 1 }));
}
