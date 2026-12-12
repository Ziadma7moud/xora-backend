import bcrypt from 'bcryptjs';
import { ApiError } from './ApiError.js';

const ROUNDS = 12;

export const hashPassword = (password) => bcrypt.hash(password, ROUNDS);

// A password that expired must really change.
export async function rejectSamePassword(password, hash) {
  if (hash && (await bcrypt.compare(password, hash))) {
    throw ApiError.validation('Choose a different password from your current one', { newPassword: 'is unchanged' });
  }
}

// When there is no account, compare against a dummy hash anyway. Otherwise the faster
// answer would reveal which emails and phone numbers exist.
const dummyHash = bcrypt.hash('no such account', ROUNDS);

export async function verifyPassword(password, hash) {
  const matches = await bcrypt.compare(password, hash ?? (await dummyHash));
  return matches && Boolean(hash);
}
