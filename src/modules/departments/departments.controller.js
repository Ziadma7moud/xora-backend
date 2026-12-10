import { sendOk } from '../../utils/respond.js';
import * as service from './departments.service.js';

export async function list(req, res) {
  sendOk(res, await service.list());
}

export async function overview(req, res) {
  sendOk(res, await service.overview());
}
