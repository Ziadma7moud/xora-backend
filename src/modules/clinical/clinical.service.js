// The doctor's case: diagnosis (including the verdict on the AI result), report,
// prescription and completion.
import {
  Analysis,
  Diagnosis,
  DiagnosisCode,
  ImagingRequest,
  Medication,
  Patient,
  Prescription,
  Report,
  User,
  Visit,
  XrayImage,
} from '../../models/index.js';
import {
  toAnalysis,
  toDiagnosis,
  toImagingRequests,
  toPatient,
  toPrescription,
  toReport,
  toVisit,
  toXrayImages,
} from '../../services/serializers.js';
import { logActivity } from '../../services/activityLog.js';
import { notifyPatient } from '../../services/patientNotifications.js';
import { saveVisit, timelineEvent } from '../../services/visitChanges.js';
import { ApiError } from '../../utils/ApiError.js';
import { escapeRegex } from '../../utils/escapeRegex.js';
import { withLock } from '../../utils/lock.js';
import { clearAlerts } from '../imaging/alerts.service.js';
import { notify } from '../notifications/notifications.service.js';
import { savePrescriptionPdf, saveReportPdf } from './clinical.pdf.js';

// A doctor writes in a case while holding it.
const CASE_STATUSES = ['called', 'in_review'];

// "No known allergies", "None" and the like raise no warning.
const NO_ALLERGY = /^(no|none|nil|n\/a)\b|^-*$/i;

async function findVisit(id) {
  const visit = await Visit.findById(id);
  if (!visit) throw ApiError.notFound('Visit not found');
  return visit;
}

async function ownCase(id, user) {
  const visit = await findVisit(id);
  if (!CASE_STATUSES.includes(visit.status) || !visit.assignedDoctor?.equals(user._id)) {
    throw ApiError.conflict('Take the case before writing in it');
  }
  return visit;
}

const hasAiResult = (visitId) => Analysis.exists({ visitId, status: 'completed' });

// Every key with an empty value ends up in `error.fields`.
function requireAll(values, message) {
  const missing = Object.keys(values).filter((field) => !values[field]);
  if (missing.length) {
    throw ApiError.validation(
      message ?? `${missing[0]} is required`,
      Object.fromEntries(missing.map((field) => [field, 'required'])),
    );
  }
}

// One diagnosis, report and prescription per visit: saving again replaces it.
async function upsert(Model, visitId, fields) {
  const document = (await Model.findOne({ visitId })) ?? new Model({ visitId });
  document.set({ ...fields, savedAt: new Date() });
  return document.save();
}

export function saveDiagnosis(visitId, input, user) {
  return withLock(visitId, async () => {
    const visit = await ownCase(visitId, user);
    const aiResult = await hasAiResult(visit._id);
    const code = input.primaryDiagnosis?.code?.trim();
    const label = input.primaryDiagnosis?.label?.trim();
    const clinicalFindings = input.clinicalFindings?.trim();
    const { severity, disposition, isDraft } = input;
    // The doctor agrees or disagrees with the AI. With no AI result there is nothing to judge.
    const aiComparison = aiResult ? (input.aiComparison ?? null) : null;
    if (!isDraft) {
      requireAll({
        primaryDiagnosis: code && label,
        clinicalFindings,
        disposition,
        ...(aiResult && { aiComparison }),
      });
    }

    visit.disposition = disposition ?? null;
    if (!isDraft) visit.timeline.push(timelineEvent('diagnosis_saved', 'Diagnosis saved', user.name));
    await saveVisit(visit, CASE_STATUSES);

    const diagnosis = await upsert(Diagnosis, visit._id, {
      doctor: user._id,
      primaryDiagnosis: code || label ? { code, label } : undefined,
      clinicalFindings,
      severity,
      disposition,
      aiComparison,
      isDraft,
    });
    return toDiagnosis(diagnosis);
  });
}

export function saveReport(visitId, input, user) {
  return withLock(visitId, async () => {
    const visit = await ownCase(visitId, user);
    const findingsAndPlan = input.findingsAndPlan.trim();
    const { patientSummary, isDraft } = input;
    if (!isDraft) {
      requireAll({ findingsAndPlan });
      visit.timeline.push(timelineEvent('report_saved', 'Report saved', user.name));
      await saveVisit(visit, CASE_STATUSES);
    }
    const report = await upsert(Report, visit._id, {
      patient: visit.patient,
      doctor: user._id,
      findingsAndPlan,
      patientSummary,
      isDraft,
    });
    return toReport(report, visit.visitCode);
  });
}

export function savePrescription(visitId, { medications, instructions }, user) {
  return withLock(visitId, async () => {
    const visit = await ownCase(visitId, user);
    if (!medications.length) {
      throw ApiError.validation('Add at least one medication', { medications: 'required' });
    }
    const { allergies } = await Patient.findById(visit.patient);
    const prescription = await upsert(Prescription, visit._id, {
      patient: visit.patient,
      doctor: user._id,
      medications,
      instructions,
      allergyWarning: allergies && !NO_ALLERGY.test(allergies) ? `Allergy on record: ${allergies}` : null,
    });
    return toPrescription(prescription, visit.visitCode);
  });
}

// The X-ray is optional: a case without one is completed with no priority.
export function complete(visitId, user) {
  return withLock(visitId, async () => {
    const visit = await ownCase(visitId, user);
    const [patient, diagnosis, report, prescription, aiResult] = await Promise.all([
      Patient.findById(visit.patient),
      Diagnosis.findOne({ visitId: visit._id }),
      Report.findOne({ visitId: visit._id }),
      Prescription.findOne({ visitId: visit._id }),
      hasAiResult(visit._id),
    ]);
    const diagnosed = diagnosis && !diagnosis.isDraft;
    requireAll(
      {
        diagnosis: diagnosed,
        report: report && !report.isDraft,
        disposition: diagnosis?.disposition,
        // A diagnosis from the first exam was written before the AI answered.
        ...(aiResult && diagnosed && { aiComparison: diagnosis.aiComparison }),
      },
      'The case is not ready to complete',
    );

    // The PDFs come first: if one fails, the case stays open and can be completed again.
    const documents = { patient, visit, diagnosis, report, prescription, doctor: user };
    report.pdfUrl = await saveReportPdf(documents);
    if (prescription) prescription.pdfUrl = await savePrescriptionPdf(documents);

    visit.set({ status: 'completed', completedAt: new Date(), disposition: diagnosis.disposition });
    visit.timeline.push(timelineEvent('completed', 'Visit completed', user.name));
    await saveVisit(visit, CASE_STATUSES);
    await report.save();
    await prescription?.save();
    // A failed analysis needs no retry any more.
    await clearAlerts(...(await ImagingRequest.distinct('_id', { visitId: visit._id })));

    await notifyPatient(visit, 'completed');
    await notifyPatient(visit, 'documents_ready');
    await notify(await User.distinct('_id', { role: 'receptionist', status: 'active' }), {
      type: 'visit_stage_changed',
      title: 'Visit completed',
      body: `${patient.fullName} · ${visit.visitCode} was completed.`,
      link: `/visits/${visit.id}`,
    });
    await logActivity(user, 'clinical', `Completed visit ${visit.visitCode}`);
    return toVisit(visit);
  });
}

const step = (key, at, optional = false) => ({ key, done: Boolean(at), optional, at: at ?? null });

// Everything the doctor's case tabs need.
export async function getCase(visitId) {
  const visit = await findVisit(visitId);
  const [patient, requests, images, analysis, diagnosis, report, prescription] = await Promise.all([
    Patient.findById(visit.patient),
    ImagingRequest.find({ visitId: visit._id }).sort({ requestedAt: 1 }),
    XrayImage.find({ visitId: visit._id }).sort({ uploadedAt: 1, _id: 1 }),
    Analysis.findOne({ visitId: visit._id }).sort({ startedAt: -1 }),
    Diagnosis.findOne({ visitId: visit._id }),
    Report.findOne({ visitId: visit._id }),
    Prescription.findOne({ visitId: visit._id }),
  ]);
  const allReviewed = images.length > 0 && images.every((image) => image.reviewedByDoctor);
  const nextSteps = [
    step('xray_ordered', requests[0]?.requestedAt, true),
    step('xray_uploaded', images[0]?.uploadedAt, true),
    step('ai_completed', analysis?.completedAt, true),
    step('review_xray', allReviewed ? images[0].uploadedAt : null, true),
    step('diagnosis', diagnosis && !diagnosis.isDraft ? diagnosis.savedAt : null),
    step('report', report && !report.isDraft ? report.savedAt : null),
    step('prescription', prescription?.savedAt, true),
    step('complete', visit.completedAt),
  ];

  return {
    visit: await toVisit(visit),
    patient: await toPatient(patient, { clinical: true }),
    imagingRequests: await toImagingRequests(requests),
    images: await toXrayImages(images),
    analysis: analysis ? toAnalysis(analysis) : null,
    diagnosis: diagnosis ? await toDiagnosis(diagnosis) : null,
    report: report ? await toReport(report, visit.visitCode) : null,
    prescription: prescription ? await toPrescription(prescription, visit.visitCode) : null,
    nextSteps,
  };
}

const matching = (search) => new RegExp(escapeRegex(search?.trim() ?? ''), 'i');

export async function diagnosisCodes(search) {
  const match = matching(search);
  const codes = await DiagnosisCode.find({ $or: [{ code: match }, { label: match }] }).sort({ code: 1 });
  return codes.map(({ code, label }) => ({ code, label }));
}

export async function medications(search) {
  const found = await Medication.find({ name: matching(search) }).sort({ name: 1 });
  return found.map(({ name }) => name);
}
