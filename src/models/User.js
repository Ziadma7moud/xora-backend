import { model } from 'mongoose';
import { PHONE_PATTERN, STAFF_ROLES, USER_STATUSES } from '../constants/enums.js';
import { baseSchema, ref } from './baseSchema.js';

// Staff only. Patients live in the Patient model.
const userSchema = baseSchema({
  name: { type: String, required: true, trim: true },
  email: { type: String, required: true, unique: true, trim: true, lowercase: true },
  phone: { type: String, match: PHONE_PATTERN },
  role: { type: String, enum: STAFF_ROLES, required: true, index: true },
  department: ref('Department'),
  status: { type: String, enum: USER_STATUSES, default: 'invited' },
  passwordHash: { type: String, select: false },
  passwordChangedAt: Date, // tokens issued before this moment are refused
  lastActiveAt: Date,
});

export const User = model('User', userSchema);
