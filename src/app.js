import cors from 'cors';
import express from 'express';
import { env } from './config/env.js';
import { errorHandler, notFound } from './middleware/errorHandler.js';
import { contract } from './middleware/openapi.js';
import { authRoutes } from './modules/auth/auth.routes.js';
import { healthRoutes } from './modules/health/health.routes.js';
import { patientAuthRoutes } from './modules/patientAuth/patientAuth.routes.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');

  app.use(cors({ origin: env.corsOrigin }));
  app.use(express.json({ limit: '1mb' }));

  app.use('/api/health', healthRoutes);

  app.use(contract);
  app.use('/api/auth', authRoutes);
  app.use('/api/patient/auth', patientAuthRoutes);

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
