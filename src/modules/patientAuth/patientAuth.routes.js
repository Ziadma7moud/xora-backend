import { Router } from 'express';
import * as controller from './patientAuth.controller.js';

export const patientAuthRoutes = Router();

patientAuthRoutes.post('/activate/start', controller.startActivation);
patientAuthRoutes.post('/activate/verify', controller.verifyActivation);
patientAuthRoutes.post('/activate/complete', controller.completeActivation);
patientAuthRoutes.post('/login', controller.login);
patientAuthRoutes.post('/forgot-password', controller.forgotPassword);
patientAuthRoutes.post('/reset-password', controller.resetPassword);
