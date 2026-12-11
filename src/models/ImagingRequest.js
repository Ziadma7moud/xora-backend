import { model } from 'mongoose';
import { IMAGING_STATUSES, SIDES, VIEWS } from '../constants/enums.js';
import { baseSchema, ref } from './baseSchema.js';

const imagingRequestSchema = baseSchema({
  visitId: ref('Visit', { required: true, index: true }),
  patient: ref('Patient', { required: true }),
  exam: { type: String, required: true, trim: true },
  bodyPart: { type: String, required: true, trim: true },
  side: { type: String, enum: SIDES, required: true },
  views: {
    type: [{ type: String, enum: VIEWS }],
    validate: { validator: (views) => views.length > 0, message: 'at least one view is required' },
  },
  clinicalNote: String,
  positioningNote: String,
  status: { type: String, enum: IMAGING_STATUSES, default: 'pending' },
  requestedBy: ref('User', { required: true }),
  requestedAt: { type: Date, default: Date.now },
  verifiedBy: ref('User', { default: null }),
  verifiedAt: { type: Date, default: null },
  overdueAt: { type: Date, default: null }, // when radiology was told that the wait is too long
  // A reported identity mismatch, until the patient is verified.
  holdReason: { type: String, default: null },
  holdAt: { type: Date, default: null },
  holdBy: ref('User', { default: null }),
});

imagingRequestSchema.index({ status: 1, requestedAt: 1 });

export const ImagingRequest = model('ImagingRequest', imagingRequestSchema);
