import { model } from 'mongoose';
import { NOTIFICATION_TYPES } from '../constants/enums.js';
import { baseSchema, ref } from './baseSchema.js';

// Belongs to one staff member or one patient.
const notificationSchema = baseSchema({
  user: ref('User'),
  patient: ref('Patient'),
  type: { type: String, enum: NOTIFICATION_TYPES, required: true },
  title: { type: String, required: true },
  body: { type: String, default: '' },
  link: String,
  read: { type: Boolean, default: false },
});

notificationSchema.pre('validate', function oneRecipient() {
  if (Boolean(this.user) === Boolean(this.patient)) {
    this.invalidate('user', 'a notification needs exactly one recipient: user or patient');
  }
});

notificationSchema.index({ user: 1, read: 1, createdAt: -1 });
notificationSchema.index({ patient: 1, createdAt: -1 });

export const Notification = model('Notification', notificationSchema);
