import { model } from 'mongoose';
import { baseSchema } from './baseSchema.js';

// ICD-10 codes for the diagnosis dropdown.
const diagnosisCodeSchema = baseSchema({
  code: { type: String, required: true, unique: true, trim: true },
  label: { type: String, required: true, trim: true },
});

export const DiagnosisCode = model('DiagnosisCode', diagnosisCodeSchema);
