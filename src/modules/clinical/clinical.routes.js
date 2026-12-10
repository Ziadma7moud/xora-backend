import { Router } from 'express';
import * as controller from './clinical.controller.js';

// /api/visits
export const visitClinicalRoutes = Router();

visitClinicalRoutes.get('/:id/case', controller.getCase);
visitClinicalRoutes.put('/:id/diagnosis', controller.saveDiagnosis);
visitClinicalRoutes.put('/:id/report', controller.saveReport);
visitClinicalRoutes.put('/:id/prescription', controller.savePrescription);
visitClinicalRoutes.post('/:id/complete', controller.complete);

// /api/diagnoses
export const diagnosisRoutes = Router();

diagnosisRoutes.get('/codes', controller.diagnosisCodes);

// /api/medications
export const medicationRoutes = Router();

medicationRoutes.get('/', controller.medications);
