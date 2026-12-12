import { sendCreated, sendNoContent, sendOk } from '../../utils/respond.js';
import * as analysis from './analysis.service.js';
import * as actions from './doctorActions.service.js';
import * as service from './imaging.service.js';

export async function order(req, res) {
  sendCreated(res, await service.order(req.params.id, req.body, req.auth.user));
}

export async function list(req, res) {
  const { items, meta } = await service.list(req.query, req.auth.user);
  sendOk(res, items, meta);
}

export async function getOne(req, res) {
  sendOk(res, await service.getDetails(req.params.id));
}

export async function verify(req, res) {
  sendOk(res, await service.verify(req.params.id, req.body, req.auth.user));
}

export async function upload(req, res) {
  const file = req.files?.find((f) => f.fieldname === 'image');
  const { view, side, technicianNote } = req.body;
  sendCreated(res, await service.upload(req.params.id, file, { view, side, technicianNote }, req.auth.user));
}

export async function reportMismatch(req, res) {
  sendOk(res, await service.reportMismatch(req.params.id, req.body.reason, req.auth.user));
}

export async function notifyRadiology(req, res) {
  sendOk(res, await actions.notifyRadiology(req.params.id, req.auth.user));
}

export async function requestNewImage(req, res) {
  sendOk(res, await actions.requestNewImage(req.params.id, req.body, req.auth.user));
}

export async function escalateAnalysis(req, res) {
  sendOk(res, await analysis.escalate(req.params.id, req.body.reason, req.auth.user));
}

export async function getAnalysis(req, res) {
  sendOk(res, await analysis.getForRequest(req.params.id));
}

export async function retryAnalysis(req, res) {
  sendOk(res, await analysis.retry(req.params.id, req.auth.user));
}

export async function markReviewed(req, res) {
  sendOk(res, await service.markReviewed(req.params.id, req.body.reviewedByDoctor));
}

export async function removeImage(req, res) {
  await service.remove(req.params.id);
  sendNoContent(res);
}

export async function visitImages(req, res) {
  sendOk(res, await service.visitImages(req.params.id));
}

export async function visitAnalysis(req, res) {
  sendOk(res, await analysis.getForVisit(req.params.id));
}
