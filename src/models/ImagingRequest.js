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
  remindedAt: { type: Date, default: null }, // when the doctor reminded radiology
  // Views the doctor wants taken again. Each upload takes its view off the list.
  retakeViews: [{ type: String, enum: VIEWS }],
  retakeReason: { type: String, default: null },
  retakeAt: { type: Date, default: null },
  retakeBy: ref('User', { default: null }),
});

// Longest waiting first. A request the doctor sent back waits from that moment.
imagingRequestSchema.statics.longestWaiting = async function longestWaiting(filter, { skip = 0, limit } = {}) {
  const found = await this.aggregate([
    { $match: filter },
    { $set: { waitingSince: { $ifNull: ['$retakeAt', '$requestedAt'] } } },
    { $sort: { waitingSince: 1, _id: 1 } },
    { $skip: skip },
    ...(limit ? [{ $limit: limit }] : []),
    { $unset: 'waitingSince' },
  ]);
  return found.map((request) => this.hydrate(request));
};

// Waiting since `time` or longer.
imagingRequestSchema.statics.waitingSince = (time) => ({
  $or: [{ retakeAt: null, requestedAt: { $lte: time } }, { retakeAt: { $lte: time } }],
});

imagingRequestSchema.index({ status: 1, requestedAt: 1 });

export const ImagingRequest = model('ImagingRequest', imagingRequestSchema);
