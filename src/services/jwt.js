import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { RevokedToken } from '../models/index.js';

export function signToken(accountId, role) {
  return jwt.sign({ role }, env.jwtSecret, {
    algorithm: 'HS256',
    subject: String(accountId),
    jwtid: randomUUID(),
    expiresIn: env.jwtExpiresIn,
  });
}

// Returns the payload, or null when the token is wrong, expired or logged out.
export async function readToken(token) {
  let payload;
  try {
    payload = jwt.verify(token, env.jwtSecret, { algorithms: ['HS256'] });
  } catch {
    return null;
  }
  return (await RevokedToken.exists({ jti: payload.jti })) ? null : payload;
}

export async function revokeToken({ jti, exp }) {
  await RevokedToken.updateOne({ jti }, { expiresAt: new Date(exp * 1000) }, { upsert: true });
}
