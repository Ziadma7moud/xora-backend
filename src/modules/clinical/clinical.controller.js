import { sendOk } from '../../utils/respond.js';
import * as service from './clinical.service.js';

export async function getCase(req, res) {
  sendOk(res, await service.getCase(req.params.id));
}

export async function saveDiagnosis(req, res) {
  sendOk(res, await service.saveDiagnosis(req.params.id, req.body, req.auth.user));
}

export async function saveReport(req, res) {
  sendOk(res, await service.saveReport(req.params.id, req.body, req.auth.user));
}

export async function savePrescription(req, res) {
  sendOk(res, await service.savePrescription(req.params.id, req.body, req.auth.user));
}

export async function complete(req, res) {
  sendOk(res, await service.complete(req.params.id, req.auth.user));
}

export async function diagnosisCodes(req, res) {
  sendOk(res, await service.diagnosisCodes(req.query.search));
}

export async function medications(req, res) {
  sendOk(res, await service.medications(req.query.search));
}
