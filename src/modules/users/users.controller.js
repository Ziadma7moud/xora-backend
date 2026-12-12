import { sendCreated, sendOk } from '../../utils/respond.js';
import * as service from './users.service.js';

export async function list(req, res) {
  const { items, meta } = await service.list(req.query);
  sendOk(res, items, meta);
}

export async function create(req, res) {
  const { name, email, phone, role, departmentId, shift } = req.body;
  sendCreated(res, await service.create({ name, email, phone, role, departmentId, shift }, req.auth.user));
}

export async function getOne(req, res) {
  sendOk(res, await service.getDetails(req.params.id));
}

export async function update(req, res) {
  const { name, phone, role, departmentId, shift } = req.body;
  sendOk(res, await service.update(req.params.id, { name, phone, role, departmentId, shift }, req.auth.user));
}

export async function unlock(req, res) {
  sendOk(res, await service.unlock(req.params.id, req.auth.user));
}

export async function setStatus(req, res) {
  sendOk(res, await service.setStatus(req.params.id, req.body.status, req.auth.user));
}
