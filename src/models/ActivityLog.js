import { model } from 'mongoose';
import { ACTIVITY_RESULTS } from '../constants/enums.js';
import { baseSchema, ref } from './baseSchema.js';

// Read-only audit log: entries are added, never edited.
const activityLogSchema = baseSchema(
  {
    at: { type: Date, default: Date.now, immutable: true },
    user: ref('User', { immutable: true }),
    action: { type: String, required: true, immutable: true },
    module: { type: String, required: true, immutable: true },
    result: { type: String, enum: ACTIVITY_RESULTS, required: true, immutable: true },
  },
  { timestamps: false },
);

activityLogSchema.index({ at: -1 });
activityLogSchema.index({ user: 1, at: -1 });
activityLogSchema.index({ module: 1, at: -1 });

export const ActivityLog = model('ActivityLog', activityLogSchema);
