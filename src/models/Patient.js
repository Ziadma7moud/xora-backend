import { Schema, model } from 'mongoose';
import { GENDERS, NATIONAL_ID_PATTERN, PHONE_PATTERN } from '../constants/enums.js';
import { baseSchema } from './baseSchema.js';

const emergencyContactSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    phone: { type: String, required: true, match: PHONE_PATTERN },
  },
  { _id: false },
);

// The hospital file and the patient-app account in one document.
const patientSchema = baseSchema({
  patientCode: { type: String, required: true, unique: true, immutable: true },
  nationalId: { type: String, required: true, unique: true, immutable: true, match: NATIONAL_ID_PATTERN },
  fullName: { type: String, required: true, trim: true },
  dateOfBirth: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ }, // a calendar day, not a moment
  gender: { type: String, enum: GENDERS, required: true },
  phone: { type: String, required: true, match: PHONE_PATTERN, index: true },
  emergencyContact: { type: emergencyContactSchema, required: true },
  allergies: { type: String, trim: true },
  medicalConditions: { type: String, trim: true },

  // Patient app
  appActivated: { type: Boolean, default: false },
  passwordHash: { type: String, select: false },
  passwordChangedAt: Date,
  notificationSettings: {
    visitUpdates: { type: Boolean, default: true },
    documentsReady: { type: Boolean, default: true },
    // safetyMessages is always true, so it is not stored
  },
});

// Patients log in with their phone, so only one activated account may use a number.
patientSchema.index(
  { phone: 1 },
  { name: 'one_app_account_per_phone', unique: true, partialFilterExpression: { appActivated: true } },
);

patientSchema.virtual('age').get(function age() {
  if (!this.dateOfBirth) return undefined;
  const [year, month, day] = this.dateOfBirth.split('-').map(Number);
  const now = new Date();
  const hadBirthday =
    now.getMonth() + 1 > month || (now.getMonth() + 1 === month && now.getDate() >= day);
  return now.getFullYear() - year - (hadBirthday ? 0 : 1);
});

// The required fields are always there, so a file is incomplete when the medical background is not.
patientSchema.virtual('isIncomplete').get(function isIncomplete() {
  return !this.allergies || !this.medicalConditions;
});

export const Patient = model('Patient', patientSchema);
