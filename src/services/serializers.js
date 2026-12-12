// Turn documents into the exact shapes of the contract.
import { DEFAULT_ROLES } from '../constants/roles.js';
import { OPEN_VISIT_STATUSES } from '../constants/enums.js';
import { Analysis, Role, Visit, XrayImage } from '../models/index.js';
import { fileUrl } from './storage.js';

async function permissionsOf(roleKey) {
  const role = await Role.findOne({ key: roleKey }).lean();
  return role?.permissions ?? DEFAULT_ROLES.find(({ key }) => key === roleKey).permissions;
}

// Contract schema: User
export async function toUser(user) {
  await user.populate('department');
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    role: user.role,
    department: user.department ? { id: user.department.id, name: user.department.name } : undefined,
    status: user.status,
    permissions: await permissionsOf(user.role),
    lastActiveAt: user.lastActiveAt,
    createdAt: user.createdAt,
    staffId: user.staffId,
    shift: user.shift || undefined,
    passwordChangedAt: user.passwordChangedAt,
    lock:
      user.lockedUntil > new Date()
        ? {
            lockedAt: user.lockedAt,
            until: user.lockedUntil,
            failedAttempts: user.failedLogins,
            firstFailedAt: user.firstFailedAt,
          }
        : undefined,
  };
}

// Contract schema: Patient. `clinical` adds what only a doctor may see.
export async function toPatient(patient, { clinical = false } = {}) {
  const openVisit = await Visit.exists({ patient: patient._id, status: { $in: OPEN_VISIT_STATUSES } });
  return {
    id: patient.id,
    patientCode: patient.patientCode,
    nationalId: patient.nationalId,
    fullName: patient.fullName,
    dateOfBirth: patient.dateOfBirth,
    age: patient.age,
    gender: patient.gender,
    phone: patient.phone,
    emergencyContact: { name: patient.emergencyContact.name, phone: patient.emergencyContact.phone },
    allergies: patient.allergies,
    medicalConditions: patient.medicalConditions,
    address: patient.address || undefined,
    ...(clinical && {
      bloodType: patient.bloodType || undefined,
      currentMedications: patient.currentMedications || undefined,
      pregnancyStatus: patient.pregnancyStatus || undefined,
      pastSurgeries: patient.pastSurgeries || undefined,
      familyHistory: patient.familyHistory || undefined,
      smoking: patient.smoking || undefined,
    }),
    hasOpenVisit: Boolean(openVisit),
    isIncomplete: patient.isIncomplete,
    appActivated: patient.appActivated,
    createdAt: patient.createdAt,
  };
}

// Contract schema: PatientSummary. One query for the whole list.
export async function toPatientSummaries(patients) {
  const withOpenVisit = await Visit.distinct('patient', {
    patient: { $in: patients.map((p) => p._id) },
    status: { $in: OPEN_VISIT_STATUSES },
  });
  const open = new Set(withOpenVisit.map(String));
  return patients.map((patient) => ({
    id: patient.id,
    patientCode: patient.patientCode,
    fullName: patient.fullName,
    age: patient.age,
    gender: patient.gender,
    phone: patient.phone,
    hasOpenVisit: open.has(patient.id),
    isIncomplete: patient.isIncomplete,
    createdAt: patient.createdAt,
  }));
}

// Contract schema: PatientLimited (what radiology may see)
export function toPatientLimited(patient) {
  return {
    id: patient.id,
    patientCode: patient.patientCode,
    fullName: patient.fullName,
    dateOfBirth: patient.dateOfBirth,
    age: patient.age,
    gender: patient.gender,
  };
}

// Contract schema: VisitSummary
export async function toVisitSummaries(visits) {
  await Visit.populate(visits, [{ path: 'patient' }, { path: 'assignedDoctor' }]);
  const summaries = await toPatientSummaries(visits.map((v) => v.patient));
  return visits.map((visit, i) => ({
    id: visit.id,
    visitCode: visit.visitCode,
    patient: summaries[i],
    reasonForVisit: visit.reasonForVisit,
    arrivalTime: visit.arrivalTime,
    status: visit.status,
    priority: visit.priority,
    aiUnavailable: visit.aiUnavailable,
    dueAt: visit.dueAt,
    assignedDoctor: visit.assignedDoctor
      ? { id: visit.assignedDoctor.id, name: visit.assignedDoctor.name }
      : null,
  }));
}

// Contract schema: Visit. `limitedPatient` hides what radiology may not see.
export async function toVisit(visit, { limitedPatient = false } = {}) {
  const [summary] = await toVisitSummaries([visit]);
  await visit.populate('createdBy');
  if (limitedPatient) {
    const { id, patientCode, fullName, age, gender } = summary.patient;
    summary.patient = { id, patientCode, fullName, age, gender };
  }
  return {
    ...summary,
    prioritySetAt: visit.prioritySetAt,
    maxWaitMinutes: visit.maxWaitMinutes,
    fairnessApplied: visit.fairnessApplied,
    disposition: visit.disposition,
    completedAt: visit.completedAt,
    cancelReason: visit.cancelReason,
    createdBy: visit.createdBy?.name,
    timeline: visit.timeline.map(({ event, label, at, by }) => ({ event, label, at, by })),
  };
}

// Contract schema: ImagingRequest
export async function toImagingRequests(requests) {
  await Promise.all(
    requests.map((r) =>
      r.populate([{ path: 'patient' }, { path: 'visitId' }, { path: 'requestedBy' }, { path: 'holdBy' }, { path: 'retakeBy' }]),
    ),
  );
  const ids = requests.map((r) => r._id);
  const [images, analyses] = await Promise.all([
    XrayImage.find({ imagingRequestId: { $in: ids } }).sort({ uploadedAt: 1 }),
    Analysis.find({ imagingRequestId: { $in: ids } }),
  ]);

  return requests.map((request) => {
    const own = images.filter((image) => image.imagingRequestId.equals(request._id));
    const analysis = analyses.find((a) => a.imagingRequestId.equals(request._id));
    // The wait ends when the images are in.
    const isWaiting = ['pending', 'verified'].includes(request.status);
    const waitingSince = request.retakeAt ?? request.requestedAt;
    const waitedUntil = isWaiting ? Date.now() : (own.at(-1)?.uploadedAt.getTime() ?? Date.now());
    return {
      id: request.id,
      visitId: request.visitId.id,
      visitCode: request.visitId.visitCode,
      patient: toPatientLimited(request.patient),
      exam: request.exam,
      bodyPart: request.bodyPart,
      side: request.side,
      views: [...request.views],
      clinicalNote: request.clinicalNote,
      positioningNote: request.positioningNote,
      status: request.status,
      requestedBy: request.requestedBy?.name,
      requestedAt: request.requestedAt,
      waitingMinutes: Math.max(0, Math.floor((waitedUntil - waitingSince.getTime()) / 60_000)),
      verifiedAt: request.verifiedAt,
      uploadedViews: own.map((image) => image.view).filter((view) => !request.retakeViews.includes(view)),
      analysisStatus: analysis?.status ?? 'pending',
      hold: request.holdAt
        ? { reason: request.holdReason, reportedAt: request.holdAt, reportedBy: request.holdBy?.name }
        : null,
      remindedAt: request.remindedAt,
      retake: request.retakeAt
        ? {
            views: [...request.retakeViews],
            reason: request.retakeReason,
            requestedAt: request.retakeAt,
            requestedBy: request.retakeBy?.name,
          }
        : null,
    };
  });
}

// Contract schema: XrayImage
export async function toXrayImages(images) {
  await XrayImage.populate(images, { path: 'uploadedBy' });
  return images.map((image) => ({
    id: image.id,
    imagingRequestId: String(image.imagingRequestId),
    view: image.view,
    fileUrl: fileUrl(image.fileUrl),
    fileName: image.fileName,
    sizeBytes: image.sizeBytes,
    uploadedBy: image.uploadedBy?.name,
    uploadedAt: image.uploadedAt,
    reviewedByDoctor: image.reviewedByDoctor,
    side: image.side,
    technicianNote: image.technicianNote,
  }));
}

// Contract schema: Analysis
export function toAnalysis(analysis) {
  return {
    id: analysis.id,
    imagingRequestId: String(analysis.imagingRequestId),
    status: analysis.status,
    suspicion: analysis.suspicion,
    region: analysis.region,
    boxes: analysis.boxes.map(({ imageId, x, y, w, h, score }) => ({ imageId: String(imageId), x, y, w, h, score })),
    modelName: analysis.modelName,
    modelVersion: analysis.modelVersion,
    attempts: analysis.attempts,
    startedAt: analysis.startedAt,
    completedAt: analysis.completedAt,
    error: analysis.error,
    escalatedAt: analysis.escalatedAt,
    escalationReason: analysis.escalationReason,
  };
}

// Contract schema: Diagnosis. A draft leaves out what is not filled in yet.
export async function toDiagnosis(diagnosis) {
  await diagnosis.populate('doctor');
  const { primaryDiagnosis } = diagnosis;
  return {
    id: diagnosis.id,
    visitId: String(diagnosis.visitId),
    primaryDiagnosis: primaryDiagnosis
      ? { code: primaryDiagnosis.code ?? undefined, label: primaryDiagnosis.label ?? undefined }
      : undefined,
    clinicalFindings: diagnosis.clinicalFindings ?? undefined,
    severity: diagnosis.severity ?? undefined,
    disposition: diagnosis.disposition ?? undefined,
    aiComparison: diagnosis.aiComparison,
    isDraft: diagnosis.isDraft,
    doctor: diagnosis.doctor?.name,
    savedAt: diagnosis.savedAt,
  };
}

// Contract schema: Report
export async function toReport(report, visitCode) {
  await report.populate('doctor');
  return {
    id: report.id,
    visitId: String(report.visitId),
    visitCode,
    findingsAndPlan: report.findingsAndPlan,
    patientSummary: report.patientSummary ?? undefined,
    isDraft: report.isDraft,
    doctor: report.doctor?.name,
    savedAt: report.savedAt,
    pdfUrl: report.pdfUrl ? fileUrl(report.pdfUrl) : null,
  };
}

// Contract schema: Prescription
export async function toPrescription(prescription, visitCode) {
  await prescription.populate('doctor');
  return {
    id: prescription.id,
    visitId: String(prescription.visitId),
    visitCode,
    medications: prescription.medications.map(({ name, dose, route, frequency, duration }) => ({
      name,
      dose,
      route,
      frequency,
      duration,
    })),
    instructions: prescription.instructions ?? undefined,
    allergyWarning: prescription.allergyWarning,
    doctor: prescription.doctor?.name,
    savedAt: prescription.savedAt,
    pdfUrl: prescription.pdfUrl ? fileUrl(prescription.pdfUrl) : null,
  };
}

// Contract schema: ActivityLog
export function toActivityLog({ id, at, user, action, module, result }) {
  return { id, at, user: user ? { id: user.id, name: user.name } : undefined, action, module, result };
}

// Contract schema: Notification
export function toNotification(notification) {
  const { id, type, title, body, link, read, createdAt } = notification;
  return { id, type, title, body, link, read, createdAt };
}
