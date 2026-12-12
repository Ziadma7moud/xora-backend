import { sendCreated, sendFile, sendOk } from '../../utils/respond.js';
import * as service from './patients.service.js';

// Only these may come from the request body. nationalId is added at registration only.
const EDITABLE = [
  'fullName',
  'dateOfBirth',
  'gender',
  'phone',
  'emergencyContact',
  'allergies',
  'medicalConditions',
  'address',
];

const MEDICAL_HISTORY = [
  'bloodType',
  'currentMedications',
  'pregnancyStatus',
  'address',
  'pastSurgeries',
  'familyHistory',
  'smoking',
];

const pick = (body, keys) =>
  Object.fromEntries(keys.filter((key) => body[key] !== undefined).map((key) => [key, body[key]]));

function editableFields(body) {
  const fields = pick(body, EDITABLE);
  if (fields.emergencyContact) {
    const { name, phone } = fields.emergencyContact;
    fields.emergencyContact = { name, phone };
  }
  return fields;
}

export async function search(req, res) {
  const { items, meta } = await service.search(req.query);
  sendOk(res, items, meta);
}

export async function register(req, res) {
  const fields = { ...editableFields(req.body), nationalId: req.body.nationalId };
  sendCreated(res, await service.register(fields, req.auth.user));
}

export async function getOne(req, res) {
  sendOk(res, await service.getFile(req.params.id, req.auth.role));
}

export async function update(req, res) {
  const { nationalId } = req.body;
  sendOk(res, await service.update(req.params.id, editableFields(req.body), nationalId, req.auth.user));
}

export async function updateMedicalHistory(req, res) {
  const changes = pick(req.body, MEDICAL_HISTORY);
  sendOk(res, await service.updateMedicalHistory(req.params.id, changes, req.auth.user));
}

export async function registrationForm(req, res) {
  sendFile(res, await service.registrationForm(req.params.id));
}

export async function visits(req, res) {
  sendOk(res, await service.visitHistory(req.params.id));
}
