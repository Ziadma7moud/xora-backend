import { model } from 'mongoose';
import { VIEWS } from '../constants/enums.js';
import { baseSchema, ref } from './baseSchema.js';

const xrayImageSchema = baseSchema({
  imagingRequestId: ref('ImagingRequest', { required: true }),
  visitId: ref('Visit', { required: true, index: true }),
  patient: ref('Patient', { required: true, index: true }),
  view: { type: String, enum: VIEWS, required: true },
  fileUrl: { type: String, required: true },
  fileName: { type: String, required: true },
  mimeType: { type: String, enum: ['image/jpeg', 'image/png'], required: true },
  sizeBytes: { type: Number, required: true },
  uploadedBy: ref('User', { required: true, index: true }),
  uploadedAt: { type: Date, default: Date.now },
  reviewedByDoctor: { type: Boolean, default: false },
});

// One image per requested view.
xrayImageSchema.index({ imagingRequestId: 1, view: 1 }, { unique: true });

export const XrayImage = model('XrayImage', xrayImageSchema);
