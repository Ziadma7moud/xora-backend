import { Router } from 'express';
import * as controller from './patientApp.controller.js';

// Mounted at /api/patient. The contract lets only the `patient` role through.
export const patientAppRoutes = Router();

patientAppRoutes.get('/home', controller.home);
patientAppRoutes.get('/visits/active', controller.activeVisit);
patientAppRoutes.get('/visits', controller.visits);
patientAppRoutes.get('/visits/:id', controller.visit);

patientAppRoutes.get('/records', controller.records);
patientAppRoutes.get('/xrays', controller.xrays);
patientAppRoutes.get('/xrays/:id/file', controller.xrayFile);
patientAppRoutes.get('/reports', controller.reports);
patientAppRoutes.get('/reports/:id', controller.report);
patientAppRoutes.get('/reports/:id/pdf', controller.reportPdf);
patientAppRoutes.get('/prescriptions', controller.prescriptions);
patientAppRoutes.get('/prescriptions/:id', controller.prescription);
patientAppRoutes.get('/prescriptions/:id/pdf', controller.prescriptionPdf);

patientAppRoutes.get('/notifications', controller.notifications);
patientAppRoutes.patch('/notifications/:id/read', controller.readNotification);

patientAppRoutes.get('/me', controller.profile);
patientAppRoutes.patch('/me', controller.updateProfile);
patientAppRoutes.patch('/me/password', controller.changePassword);
patientAppRoutes.get('/me/notification-settings', controller.notificationSettings);
patientAppRoutes.patch('/me/notification-settings', controller.updateNotificationSettings);

patientAppRoutes.post('/support', controller.support);
