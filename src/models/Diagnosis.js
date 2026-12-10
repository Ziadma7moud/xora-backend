import { Schema, model } from 'mongoose';
import { AI_COMPARISONS, DISPOSITIONS, SEVERITIES } from '../constants/enums.js';
import { baseSchema, ref } from './baseSchema.js';

// A copy of the code and label, so editing the dropdown never rewrites an old diagnosis.
const primaryDiagnosisSchema = new Schema({ code: String, label: String }, { _id: false });

// One per visit. A draft may leave every field empty.
const diagnosisSchema = baseSchema({
  visitId: ref('Visit', { required: true, unique: true }),
  doctor: ref('User', { required: true }),
  primaryDiagnosis: primaryDiagnosisSchema,
  clinicalFindings: String,
  severity: { type: String, enum: SEVERITIES },
  disposition: { type: String, enum: DISPOSITIONS },
  aiComparison: { type: String, enum: [...AI_COMPARISONS, null], default: null },
  isDraft: { type: Boolean, required: true },
  savedAt: { type: Date, default: Date.now },
});

diagnosisSchema.pre('validate', function finalNeedsTheMainFields() {
  if (this.isDraft) return;
  for (const field of ['primaryDiagnosis', 'clinicalFindings', 'disposition']) {
    if (!this[field]) this.invalidate(field, 'required', this[field], 'required');
  }
});

export const Diagnosis = model('Diagnosis', diagnosisSchema);
