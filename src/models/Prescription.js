import { Schema, model } from 'mongoose';
import { ROUTES } from '../constants/enums.js';
import { baseSchema, ref } from './baseSchema.js';

const medicationSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    dose: { type: String, required: true, trim: true },
    route: { type: String, enum: ROUTES, required: true },
    frequency: { type: String, required: true, trim: true },
    duration: { type: String, required: true, trim: true },
  },
  { _id: false },
);

// One per visit.
const prescriptionSchema = baseSchema({
  visitId: ref('Visit', { required: true, unique: true }),
  patient: ref('Patient', { required: true, index: true }),
  doctor: ref('User', { required: true }),
  medications: [medicationSchema],
  instructions: String,
  allergyWarning: { type: String, default: null },
  savedAt: { type: Date, default: Date.now },
  pdfUrl: { type: String, default: null },
});

export const Prescription = model('Prescription', prescriptionSchema);
