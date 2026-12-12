import { Schema, model } from 'mongoose';
import {
  DISPOSITIONS,
  OPEN_VISIT_STATUSES,
  PRIORITIES,
  TIMELINE_EVENTS,
  VISIT_STATUSES,
} from '../constants/enums.js';
import { baseSchema, ref } from './baseSchema.js';

const timelineEventSchema = new Schema(
  {
    event: { type: String, enum: TIMELINE_EVENTS, required: true },
    label: { type: String, required: true },
    at: { type: Date, default: Date.now },
    by: String, // the person's name; empty for automatic steps
  },
  { _id: false },
);

const visitSchema = baseSchema({
  visitCode: { type: String, required: true, unique: true, immutable: true },
  patient: ref('Patient', { required: true, immutable: true }),
  reasonForVisit: { type: String, required: true, trim: true },
  arrivalTime: { type: Date, default: Date.now, immutable: true },
  status: { type: String, enum: VISIT_STATUSES, default: 'registered' },
  createdBy: ref('User', { required: true }),
  assignedDoctor: ref('User', { default: null }),

  // All empty until the AI answers or fails. priorityAnalysis is the analysis that set them.
  priority: { type: String, enum: [...PRIORITIES, null], default: null },
  priorityAnalysis: ref('Analysis', { default: null }),
  prioritySetAt: { type: Date, default: null },
  dueAt: { type: Date, default: null },
  maxWaitMinutes: { type: Number, default: null },
  aiUnavailable: { type: Boolean, default: false }, // the AI failed, so the priority is the default one
  fairnessApplied: { type: Boolean, default: false },
  overdueAt: { type: Date, default: null }, // when the staff were told that dueAt passed

  disposition: { type: String, enum: [...DISPOSITIONS, null], default: null },
  completedAt: { type: Date, default: null },
  cancelReason: { type: String, default: null },
  timeline: [timelineEventSchema],
});

// Only the analysis sets the priority (its result, or the default when it failed), and it sets all the fields together.
visitSchema.pre('validate', function priorityComesFromTheAi() {
  const together = [this.priority, this.priorityAnalysis, this.prioritySetAt, this.dueAt, this.maxWaitMinutes];
  const filled = together.filter((value) => value !== null && value !== undefined).length;
  if (filled !== 0 && filled !== together.length) {
    this.invalidate('priority', 'priority can only be set together with the AI analysis it comes from');
  }
});

// A patient can have only one open visit.
visitSchema.index(
  { patient: 1 },
  {
    name: 'one_open_visit_per_patient',
    unique: true,
    partialFilterExpression: { status: { $in: OPEN_VISIT_STATUSES } },
  },
);
visitSchema.index({ patient: 1, arrivalTime: -1 });
visitSchema.index({ status: 1, priority: 1, dueAt: 1 });
visitSchema.index({ assignedDoctor: 1, status: 1 });

export const Visit = model('Visit', visitSchema);
