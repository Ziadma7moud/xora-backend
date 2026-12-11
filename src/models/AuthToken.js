import { Schema, model } from 'mongoose';

export const AUTH_TOKEN_KINDS = [
  'staff_invite',
  'staff_reset',
  'patient_activation_otp',
  'patient_activation',
  'patient_reset_otp',
];

// Single-use secrets: email links and OTPs. Only a hash is stored.
const authTokenSchema = new Schema({
  kind: { type: String, enum: AUTH_TOKEN_KINDS, required: true },
  subject: { type: Schema.Types.ObjectId, required: true }, // a User or a Patient
  hash: { type: String, required: true, index: true },
  phone: String, // patient_activation only
  attempts: { type: Number, default: 0 },
  issuedAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true },
});

// A new token replaces the old one.
authTokenSchema.index({ kind: 1, subject: 1 }, { unique: true });
authTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const AuthToken = model('AuthToken', authTokenSchema);
