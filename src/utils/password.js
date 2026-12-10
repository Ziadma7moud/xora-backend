import bcrypt from 'bcryptjs';

const ROUNDS = 12;

export const hashPassword = (password) => bcrypt.hash(password, ROUNDS);

// When there is no account, compare against a dummy hash anyway. Otherwise the faster
// answer would reveal which emails and phone numbers exist.
const dummyHash = bcrypt.hash('no such account', ROUNDS);

export async function verifyPassword(password, hash) {
  const matches = await bcrypt.compare(password, hash ?? (await dummyHash));
  return matches && Boolean(hash);
}
