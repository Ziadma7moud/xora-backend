import { model } from 'mongoose';
import { baseSchema, ref } from './baseSchema.js';

const supportMessageSchema = baseSchema({
  patient: ref('Patient', { required: true, index: true }),
  subject: { type: String, required: true, trim: true },
  message: { type: String, required: true, trim: true },
});

export const SupportMessage = model('SupportMessage', supportMessageSchema);
