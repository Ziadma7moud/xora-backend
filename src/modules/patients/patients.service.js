import { Patient, Visit } from '../../models/index.js';
import { logActivity } from '../../services/activityLog.js';
import { toPatient, toPatientLimited, toPatientSummaries, toVisitSummaries } from '../../services/serializers.js';
import { ApiError } from '../../utils/ApiError.js';
import { escapeRegex } from '../../utils/escapeRegex.js';
import { paging } from '../../utils/pagination.js';
import { nextPatientCode } from '../../utils/sequence.js';
import { registrationPdf } from './patients.pdf.js';

async function findPatient(id) {
  const patient = await Patient.findById(id);
  if (!patient) throw ApiError.notFound('Patient not found');
  return patient;
}

function rejectFutureBirth(dateOfBirth) {
  if (dateOfBirth && dateOfBirth > new Date().toISOString().slice(0, 10)) {
    throw ApiError.validation('dateOfBirth cannot be in the future', { dateOfBirth: 'cannot be in the future' });
  }
}

const alreadyRegistered = (existing) =>
  ApiError.conflict('This national ID is already registered', { existingPatientId: existing.id });

export async function search(query) {
  const { page, limit, skip } = paging(query);
  const text = query.search?.trim();
  const match = text && new RegExp(escapeRegex(text), 'i');
  const filter = match
    ? { $or: [{ fullName: match }, { nationalId: match }, { phone: match }, { patientCode: match }] }
    : {};

  const [found, total] = await Promise.all([
    Patient.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit),
    Patient.countDocuments(filter),
  ]);
  return { items: await toPatientSummaries(found), meta: { page, limit, total } };
}

// A phone number may already be in use (a mother and her child), so it is never checked.
export async function registrationForm(id) {
  const patient = await Patient.findById(id);
  if (!patient) throw ApiError.notFound('Patient not found');
  return {
    name: `registration-${patient.patientCode}.pdf`,
    type: 'application/pdf',
    content: await registrationPdf(patient),
  };
}

export async function register(fields, user) {
  rejectFutureBirth(fields.dateOfBirth);
  const existing = await Patient.findOne({ nationalId: fields.nationalId });
  if (existing) throw alreadyRegistered(existing);

  let patient;
  try {
    patient = await Patient.create({ ...fields, patientCode: await nextPatientCode() });
  } catch (err) {
    // Two desks registering the same person at the same moment.
    if (err.code === 11000 && err.keyPattern?.nationalId) {
      throw alreadyRegistered(await Patient.findOne({ nationalId: fields.nationalId }));
    }
    throw err;
  }
  await logActivity(user, 'patients', `Registered patient ${patient.patientCode}`);
  return toPatient(patient);
}

export async function getFile(id, role) {
  const patient = await findPatient(id);
  if (role === 'radiographer') return toPatientLimited(patient);
  return toPatient(patient, { clinical: role === 'doctor' });
}

export async function update(id, changes, nationalId, user) {
  const patient = await findPatient(id);
  if (nationalId !== undefined && nationalId !== patient.nationalId) {
    throw ApiError.validation('nationalId cannot be changed', { nationalId: 'cannot be changed' });
  }
  rejectFutureBirth(changes.dateOfBirth);
  patient.set(changes);
  await patient.save();
  await logActivity(user, 'patients', `Edited patient ${patient.patientCode}`);
  return toPatient(patient);
}

// The doctor may not touch the registration data here: the controller picks the fields.
export async function updateMedicalHistory(id, changes, user) {
  const patient = await findPatient(id);
  if (!Object.keys(changes).length) throw ApiError.validation('Send at least one field');
  if (changes.pregnancyStatus && patient.gender === 'male') {
    throw ApiError.validation('pregnancyStatus does not apply to this patient', { pregnancyStatus: 'invalid' });
  }
  patient.set(changes);
  await patient.save();
  await logActivity(user, 'patients', `Edited the medical history of patient ${patient.patientCode}`);
  return toPatient(patient, { clinical: true });
}

export async function visitHistory(id) {
  const patient = await findPatient(id);
  return toVisitSummaries(await Visit.find({ patient: patient._id }).sort({ arrivalTime: -1 }));
}
