// The patient app. Every query is filtered by the logged-in patient, so another patient's
// visit, image or document looks like one that does not exist.
import { OPEN_VISIT_STATUSES } from '../../constants/enums.js';
import { OVERDUE_STATUSES } from '../../constants/rules.js';
import { Notification, Patient, Prescription, Report, SupportMessage, Visit, XrayImage } from '../../models/index.js';
import {
  toNotification,
  toPatient,
  toPrescription,
  toReport,
  toVisitSummaries,
  toXrayImages,
} from '../../services/serializers.js';
import { keyOf, storage } from '../../services/storage.js';
import { ApiError } from '../../utils/ApiError.js';
import { hashPassword, verifyPassword } from '../../utils/password.js';
import { orderQueue } from '../queue/queue.service.js';

const LATEST_UPDATES = 5;

// Visit status -> what the patient is told: [stage, stageText].
const STAGES = {
  registered: ['waiting_first_exam', 'Waiting for the first exam'],
  waiting_xray: ['waiting_xray', 'Waiting for your X-ray'],
  ai_processing: ['result_pending', 'Waiting for your X-ray result'],
  waiting_doctor: ['waiting_doctor', 'Waiting for the doctor'],
  called: ['doctor_reviewing', 'The doctor is ready for you'],
  in_review: ['doctor_reviewing', 'The doctor is reviewing your case'],
  completed: ['completed', 'Visit completed'],
  cancelled: ['cancelled', 'Visit cancelled'],
};

// The steps a patient sees. Anything not listed (AI results, the doctor's drafts) stays with
// the staff, and so do staff names.
const TIMELINE_LABELS = {
  registered: 'Registered at reception',
  visit_created: 'Visit opened',
  first_exam: 'First exam done',
  xray_requested: 'X-ray requested',
  xray_uploaded: 'X-ray taken',
  assigned: 'A doctor took your case',
  review_started: 'The doctor started the review',
  completed: 'Visit completed',
  cancelled: 'Visit cancelled',
};

// These patients have yet to see a doctor, so they have a place in line.
const IN_LINE = ['registered', 'waiting_doctor'];

async function placeInLine(visit) {
  const { ready, awaiting } = await orderQueue();
  const line = [...ready, ...awaiting].filter((v) => IN_LINE.includes(v.status));
  const index = line.findIndex((v) => v.id === visit.id);
  return index === -1 ? null : index + 1;
}

// Contract schema: PatientVisitTracking
async function toTracking(visit) {
  const [stage, stageText] = STAGES[visit.status];
  const msLeft = visit.dueAt ? visit.dueAt.getTime() - Date.now() : null;
  const delayed = OVERDUE_STATUSES.includes(visit.status) && msLeft !== null && msLeft < 0;
  const hasEstimate = visit.status === 'waiting_doctor' && msLeft !== null && !delayed;
  return {
    visitId: visit.id,
    visitCode: visit.visitCode,
    stage,
    stageText,
    delayed,
    queuePosition: IN_LINE.includes(visit.status) ? await placeInLine(visit) : null,
    // The longest the patient should still wait: the time left until dueAt.
    estimatedWaitMinutes: hasEstimate ? Math.ceil(msLeft / 60_000) : null,
    updatedAt: visit.updatedAt,
    timeline: visit.timeline
      .filter(({ event }) => TIMELINE_LABELS[event])
      .map(({ event, at }) => ({ event, label: TIMELINE_LABELS[event], at })),
  };
}

export async function activeVisit(patient) {
  const visit = await Visit.findOne({ patient: patient._id, status: { $in: OPEN_VISIT_STATUSES } });
  return visit ? toTracking(visit) : null;
}

const findNotifications = (patient) => Notification.find({ patient: patient._id }).sort({ createdAt: -1, _id: -1 });

export async function home(patient) {
  const [visit, latest] = await Promise.all([activeVisit(patient), findNotifications(patient).limit(LATEST_UPDATES)]);
  return { activeVisit: visit, latestUpdates: latest.map(toNotification) };
}

export async function visits(patient) {
  return toVisitSummaries(await Visit.find({ patient: patient._id }).sort({ arrivalTime: -1 }));
}

export async function visit(patient, id) {
  const found = await Visit.findOne({ _id: id, patient: patient._id });
  if (!found) throw ApiError.notFound('Visit not found');
  return toTracking(found);
}

// A report or prescription is the patient's to read once the doctor has completed the visit.
async function released(Model, patient, filter = {}) {
  const completed = await Visit.find({ patient: patient._id, status: 'completed' }).select('visitCode');
  const codes = new Map(completed.map((v) => [v.id, v.visitCode]));
  const documents = await Model.find({ ...filter, patient: patient._id, visitId: { $in: [...codes.keys()] } }).sort({
    savedAt: -1,
  });
  return documents.map((document) => ({ document, visitCode: codes.get(String(document.visitId)) }));
}

const releasedReports = (patient, filter) => released(Report, patient, { ...filter, isDraft: false });
const releasedPrescriptions = (patient, filter) => released(Prescription, patient, filter);

async function oneReport(patient, id) {
  const [found] = await releasedReports(patient, { _id: id });
  if (!found) throw ApiError.notFound('Report not found');
  return found;
}

async function onePrescription(patient, id) {
  const [found] = await releasedPrescriptions(patient, { _id: id });
  if (!found) throw ApiError.notFound('Prescription not found');
  return found;
}

export async function records(patient) {
  const own = { patient: patient._id };
  const [xrayCount, reportList, prescriptionList, visitCount] = await Promise.all([
    XrayImage.countDocuments(own),
    releasedReports(patient),
    releasedPrescriptions(patient),
    Visit.countDocuments(own),
  ]);
  return { xrays: xrayCount, reports: reportList.length, prescriptions: prescriptionList.length, visits: visitCount };
}

export async function xrays(patient) {
  const images = await XrayImage.find({ patient: patient._id }).sort({ uploadedAt: -1, _id: -1 });
  // The technician's note is written for staff.
  return (await toXrayImages(images)).map(({ technicianNote, ...image }) => image);
}

async function readStored(path, missing) {
  if (!path) throw ApiError.notFound(missing);
  try {
    return await storage.read(keyOf(path));
  } catch (err) {
    if (err.code === 'ENOENT') throw ApiError.notFound(missing);
    throw err;
  }
}

export async function xrayFile(patient, id) {
  const image = await XrayImage.findOne({ _id: id, patient: patient._id });
  if (!image) throw ApiError.notFound('Image not found');
  const content = await readStored(image.fileUrl, 'Image file not found');
  return { name: image.fileName, type: image.mimeType, content };
}

export async function reports(patient) {
  const found = await releasedReports(patient);
  return Promise.all(found.map(({ document, visitCode }) => toReport(document, visitCode)));
}

export async function report(patient, id) {
  const { document, visitCode } = await oneReport(patient, id);
  return toReport(document, visitCode);
}

async function pdf(kind, { document, visitCode }) {
  const content = await readStored(document.pdfUrl, 'PDF not found');
  return { name: `${kind}-${visitCode}.pdf`, type: 'application/pdf', content };
}

export async function reportPdf(patient, id) {
  return pdf('report', await oneReport(patient, id));
}

export async function prescriptions(patient) {
  const found = await releasedPrescriptions(patient);
  return Promise.all(found.map(({ document, visitCode }) => toPrescription(document, visitCode)));
}

export async function prescription(patient, id) {
  const { document, visitCode } = await onePrescription(patient, id);
  return toPrescription(document, visitCode);
}

export async function prescriptionPdf(patient, id) {
  return pdf('prescription', await onePrescription(patient, id));
}

export async function notifications(patient) {
  return (await findNotifications(patient)).map(toNotification);
}

export async function readNotification(patient, id) {
  const { matchedCount } = await Notification.updateOne({ _id: id, patient: patient._id }, { read: true });
  if (!matchedCount) throw ApiError.notFound('Notification not found');
}

export const profile = (patient) => toPatient(patient);

// The emergency contact is the only thing a patient may edit.
export async function updateProfile(patient, emergencyContact) {
  if (emergencyContact) {
    const { name, phone } = emergencyContact;
    patient.set({ emergencyContact: { name, phone } });
    await patient.save();
  }
  return toPatient(patient);
}

// Family members on the same phone share the password, so it changes for all of them.
// Every session that started before this moment is logged out.
export async function changePassword(patient, currentPassword, newPassword) {
  const { passwordHash } = await Patient.findById(patient._id).select('+passwordHash');
  if (!(await verifyPassword(currentPassword, passwordHash))) {
    throw ApiError.validation('The current password is wrong', { currentPassword: 'is wrong' });
  }
  await Patient.updateMany(
    { phone: patient.phone, appActivated: true, passwordHash },
    { passwordHash: await hashPassword(newPassword), passwordChangedAt: new Date() },
  );
}

// Contract schema: PatientNotificationSettings. Safety messages cannot be turned off.
export function notificationSettings(patient) {
  const { visitUpdates, documentsReady } = patient.notificationSettings;
  return { visitUpdates, documentsReady, safetyMessages: true };
}

export async function updateNotificationSettings(patient, changes) {
  for (const [name, value] of Object.entries(changes)) {
    if (value !== undefined) patient.set(`notificationSettings.${name}`, value);
  }
  await patient.save();
  return notificationSettings(patient);
}

export async function contactSupport(patient, subject, message) {
  await SupportMessage.create({ patient: patient._id, subject, message });
}
