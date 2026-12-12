import { model } from 'mongoose';
import { PHONE_PATTERN, STAFF_ROLES, USER_STATUSES } from '../constants/enums.js';
import { nextStaffId } from '../utils/sequence.js';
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
  staffId: { type: String, unique: true, sparse: true },
  shift: { type: String, trim: true },
  // Tokens issued before either of these moments are refused.
  passwordChangedAt: Date, // shown on My Profile, so only a new password sets it
  sessionsEndedAt: Date, // set when the account is deactivated
  lastActiveAt: Date,
  // Wrong passwords since the last good login, and the lock they caused (services/lockout.js).
  failedLogins: { type: Number, default: 0 },
  firstFailedAt: Date,
  lockedAt: Date,
  lockedUntil: { type: Date, index: true },
});

userSchema.pre('save', async function giveStaffId() {
  this.staffId ??= await nextStaffId();
});

export const User = model('User', userSchema);
