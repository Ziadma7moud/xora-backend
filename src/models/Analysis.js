import { Schema, model } from 'mongoose';
import { ANALYSIS_STATUSES } from '../constants/enums.js';
import { baseSchema, ref } from './baseSchema.js';

const fraction = { type: Number, min: 0, max: 1, required: true };

// Fractions (0-1) of the image width and height.
const boxSchema = new Schema(
  {
    imageId: ref('XrayImage', { required: true }),
    x: fraction,
    y: fraction,
    w: fraction,
    h: fraction,
    score: fraction,
  },
  { _id: false },
);

// One per imaging request. A retry updates the same document.
const analysisSchema = baseSchema({
  imagingRequestId: ref('ImagingRequest', { required: true, unique: true }),
  visitId: ref('Visit', { required: true, index: true }),
  status: { type: String, enum: ANALYSIS_STATUSES, default: 'pending' },
  suspicion: { type: Number, min: 0, max: 100, default: null },
  region: { type: String, default: null },
  boxes: [boxSchema],
  modelName: String,
  modelVersion: String,
  attempts: { type: Number, default: 0 },
  startedAt: Date,
  completedAt: { type: Date, default: null },
  error: { type: String, default: null },
  escalatedAt: { type: Date, default: null },
  escalationReason: { type: String, default: null },
});

export const Analysis = model('Analysis', analysisSchema);
