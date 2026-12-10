import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const envFile = resolve(root, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name}. Copy .env.example to .env and fill it in.`);
  return value;
}

const nodeEnv = process.env.NODE_ENV ?? 'development';

export const env = Object.freeze({
  nodeEnv,
  isProduction: nodeEnv === 'production',
  port: Number(process.env.PORT ?? 5000),
  mongoUri: required('MONGODB_URI'),
  jwtSecret: required('JWT_SECRET'),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '12h',
  corsOrigin: process.env.CORS_ORIGIN ?? 'http://localhost:5173',
  frontendUrl: process.env.FRONTEND_URL ?? 'http://localhost:5173',
  // The address browsers reach this API at. File links start with it.
  publicBaseUrl: (process.env.PUBLIC_BASE_URL ?? 'http://localhost:5000').replace(/\/+$/, ''),
  // Read on every use, so tests can point it at their own fake AI service.
  get aiServiceUrl() {
    return process.env.AI_SERVICE_URL ?? 'http://localhost:4020';
  },
  storageDriver: process.env.STORAGE_DRIVER ?? 'local',
  // A relative path starts at the project folder.
  uploadDir: resolve(root, process.env.UPLOAD_DIR ?? 'uploads'),
  validateResponses: process.env.VALIDATE_RESPONSES === 'true',
  seedPassword: process.env.SEED_PASSWORD ?? 'Str0ngPass!',
});

if (env.jwtSecret.length < 32) throw new Error('JWT_SECRET must be at least 32 characters.');
