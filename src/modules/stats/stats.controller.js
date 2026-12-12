import { sendFile, sendOk } from '../../utils/respond.js';
import * as service from './stats.service.js';

const weeksOf = (req) => Number(req.query.weeks ?? 4);

export async function get(req, res) {
  sendOk(res, await service.get(weeksOf(req), req.query.departmentId));
}

export async function pdf(req, res) {
  sendFile(res, await service.pdf(weeksOf(req), req.query.departmentId, req.auth.user));
}
