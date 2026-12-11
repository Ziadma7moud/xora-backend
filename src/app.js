import cors from 'cors';
import express from 'express';
import { env } from './config/env.js';
import { errorHandler, notFound } from './middleware/errorHandler.js';
import { contract } from './middleware/openapi.js';
import { activityLogRoutes } from './modules/activityLogs/activityLogs.routes.js';
import { authRoutes } from './modules/auth/auth.routes.js';
import { diagnosisRoutes, medicationRoutes, visitClinicalRoutes } from './modules/clinical/clinical.routes.js';
import { dashboardRoutes } from './modules/dashboards/dashboards.routes.js';
import { departmentRoutes } from './modules/departments/departments.routes.js';
import { healthRoutes } from './modules/health/health.routes.js';
import { imageRoutes, imagingRequestRoutes, visitImagingRoutes } from './modules/imaging/imaging.routes.js';
import { meRoutes } from './modules/me/me.routes.js';
import { notificationRoutes } from './modules/notifications/notifications.routes.js';
import { patientAppRoutes } from './modules/patientApp/patientApp.routes.js';
import { patientAuthRoutes } from './modules/patientAuth/patientAuth.routes.js';
import { patientRoutes } from './modules/patients/patients.routes.js';
import { queueRoutes } from './modules/queue/queue.routes.js';
import { roleRoutes } from './modules/roles/roles.routes.js';
import { settingsRoutes } from './modules/settings/settings.routes.js';
import { statsRoutes } from './modules/stats/stats.routes.js';
import { userRoutes } from './modules/users/users.routes.js';
import { visitRoutes } from './modules/visits/visits.routes.js';
import { serveUpload } from './services/storage.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');

  app.use(cors({ origin: env.corsOrigin }));
  app.use(express.json({ limit: '1mb' }));

  app.use('/api/health', healthRoutes);
  app.use('/uploads', serveUpload);

  app.use(contract);
  app.use('/api/auth', authRoutes);
  app.use('/api/patient/auth', patientAuthRoutes);
  app.use('/api/patient', patientAppRoutes);
  app.use('/api/me', meRoutes);
  app.use('/api/notifications', notificationRoutes);
  app.use('/api/patients', patientRoutes);
  app.use('/api/visits', visitRoutes);
  app.use('/api/visits', visitImagingRoutes);
  app.use('/api/visits', visitClinicalRoutes);
  app.use('/api/diagnoses', diagnosisRoutes);
  app.use('/api/medications', medicationRoutes);
  app.use('/api/queue', queueRoutes);
  app.use('/api/imaging-requests', imagingRequestRoutes);
  app.use('/api/images', imageRoutes);
  app.use('/api/dashboard', dashboardRoutes);
  app.use('/api/users', userRoutes);
  app.use('/api/roles', roleRoutes);
  app.use('/api/departments', departmentRoutes);
  app.use('/api/activity-logs', activityLogRoutes);
  app.use('/api/stats', statsRoutes);
  app.use('/api/settings', settingsRoutes);

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
