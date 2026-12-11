import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { env } from '../config/env.js';
import { AuthToken } from '../models/index.js';

const MINUTE = 60_000;
const OTP_TTL = 5 * MINUTE;
const OTP_RESEND_AFTER = MINUTE;
const OTP_MAX_ATTEMPTS = 5;

export const LINK_TTL = Object.freeze({
  staff_invite: 7 * 24 * 60 * MINUTE,
  staff_reset: 60 * MINUTE,
  patient_activation: 15 * MINUTE,
});

const hashSecret = (secret) => createHmac('sha256', env.jwtSecret).update(secret).digest('hex');

async function store(kind, subject, hash, ttl, phone) {
  const now = Date.now();
  await AuthToken.updateOne(
    { kind, subject },
    { hash, phone, attempts: 0, issuedAt: new Date(now), expiresAt: new Date(now + ttl) },
    { upsert: true },
  );
}

// A long random token, for email links and the activation step.
// `phone` ties the activation step to the number that received the code.
export async function issueLinkToken(kind, subject, { phone } = {}) {
  const token = randomBytes(32).toString('base64url');
  await store(kind, subject, hashSecret(`${kind}:${token}`), LINK_TTL[kind], phone);
  return token;
}

// Looks at a token without using it up.
export function findLinkToken(kind, token) {
  return AuthToken.findOne({ kind, hash: hashSecret(`${kind}:${token}`), expiresAt: { $gt: new Date() } });
}

// Returns the account id, or null. The token works once.
export async function useLinkToken(kind, token) {
  const found = await AuthToken.findOneAndDelete({
    kind,
    hash: hashSecret(`${kind}:${token}`),
    expiresAt: { $gt: new Date() },
  });
  return found?.subject ?? null;
}

// Returns the 6-digit code, or null when the last one was sent less than 60 seconds ago.
export async function issueOtp(kind, subject) {
  const recent = await AuthToken.exists({
    kind,
    subject,
    issuedAt: { $gt: new Date(Date.now() - OTP_RESEND_AFTER) },
  });
  if (recent) return null;

  const otp = String(randomInt(1_000_000)).padStart(6, '0');
  await store(kind, subject, hashSecret(`${kind}:${subject}:${otp}`), OTP_TTL);
  return otp;
}

// True when the code is right. It works once and allows 5 tries.
export async function useOtp(kind, subject, otp) {
  const found = await AuthToken.findOneAndUpdate(
    { kind, subject, expiresAt: { $gt: new Date() }, attempts: { $lt: OTP_MAX_ATTEMPTS } },
    { $inc: { attempts: 1 } },
  );
  if (!found) return false;

  const expected = Buffer.from(found.hash, 'hex');
  const actual = Buffer.from(hashSecret(`${kind}:${subject}:${otp}`), 'hex');
  if (!timingSafeEqual(expected, actual)) return false;

  const { deletedCount } = await AuthToken.deleteOne({ _id: found._id, hash: found.hash });
  return deletedCount === 1;
}
