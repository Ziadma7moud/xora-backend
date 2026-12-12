import { Router } from 'express';
import * as controller from './patients.controller.js';

export const patientRoutes = Router();

patientRoutes.get('/', controller.search);
patientRoutes.post('/', controller.register);
patientRoutes.get('/:id', controller.getOne);
patientRoutes.patch('/:id', controller.update);
patientRoutes.patch('/:id/medical-history', controller.updateMedicalHistory);
patientRoutes.get('/:id/registration-form', controller.registrationForm);
patientRoutes.get('/:id/visits', controller.visits);
