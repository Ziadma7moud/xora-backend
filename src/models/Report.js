import { model } from 'mongoose';
import { baseSchema, ref } from './baseSchema.js';

// One per visit. Written by the doctor; AI text is never copied in.
const reportSchema = baseSchema({
  visitId: ref('Visit', { required: true, unique: true }),
  patient: ref('Patient', { required: true, index: true }),
  doctor: ref('User', { required: true }),
  findingsAndPlan: { type: String, default: '' }, // may be empty in a draft
  patientSummary: String,
  isDraft: { type: Boolean, required: true },
  savedAt: { type: Date, default: Date.now },
  pdfUrl: { type: String, default: null },
});

export const Report = model('Report', reportSchema);
