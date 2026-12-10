// Where uploaded files live. A cloud driver needs the same four functions as `local`,
// and its `url` would return the provider's own signed link.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';

const LINK_SECONDS = 60 * 60;

const signature = (key, expires) =>
  createHmac('sha256', env.jwtSecret).update(`file:${key}:${expires}`).digest('base64url');

// A browser <img> cannot send the login token, so the link itself is the permission:
// it is signed and stops working after an hour.
const local = {
  async save(key, buffer) {
    const path = join(env.uploadDir, key);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, buffer, { flag: 'wx' });
  },
  read: (key) => readFile(join(env.uploadDir, key)),
  remove: (key) => rm(join(env.uploadDir, key), { force: true }),
  url(key) {
    const expires = Math.floor(Date.now() / 1000) + LINK_SECONDS;
    return `${env.publicBaseUrl}/uploads/${key}?expires=${expires}&signature=${signature(key, expires)}`;
  },
};

const drivers = { local };

export const storage = drivers[env.storageDriver];
if (!storage) {
  throw new Error(`Unknown STORAGE_DRIVER "${env.storageDriver}". Use: ${Object.keys(drivers).join(', ')}.`);
}

// The database keeps "/uploads/<key>", without a signature.
export const storedPath = (key) => `/uploads/${key}`;
export const keyOf = (path) => path.replace(/^\/uploads\//, '');
export const fileUrl = (path) => storage.url(keyOf(path));

// GET /uploads/<key>?expires=&signature= (local driver)
export function serveUpload(req, res, next) {
  const key = req.path.slice(1);
  const { expires, signature: given } = req.query;
  const expected = Buffer.from(signature(key, expires));
  const received = Buffer.from(String(given ?? ''));
  const valid =
    received.length === expected.length &&
    timingSafeEqual(received, expected) &&
    Number(expires) * 1000 > Date.now();
  if (!valid) return next(ApiError.forbidden('This file link is not valid or has expired'));

  res.set({ 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff' });
  res.sendFile(key, { root: env.uploadDir }, (err) => {
    if (err && !res.headersSent) next(ApiError.notFound('File not found'));
  });
}
