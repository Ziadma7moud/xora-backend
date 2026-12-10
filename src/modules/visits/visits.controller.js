import { sendCreated, sendOk } from '../../utils/respond.js';
import * as service from './visits.service.js';

export async function list(req, res) {
  const { items, meta } = await service.list(req.query, req.auth.user);
  sendOk(res, items, meta);
}

export async function open(req, res) {
  const { patientId, reasonForVisit } = req.body;
  sendCreated(res, await service.open(patientId, reasonForVisit, req.auth.user));
}

export async function getOne(req, res) {
  sendOk(res, await service.getDetails(req.params.id, req.auth.role));
}

export async function assign(req, res) {
  sendOk(res, await service.assign(req.params.id, req.auth.user));
}

export async function startReview(req, res) {
  sendOk(res, await service.startReview(req.params.id, req.auth.user));
}

export async function cancel(req, res) {
  sendOk(res, await service.cancel(req.params.id, req.body.reason, req.auth.user));
}
