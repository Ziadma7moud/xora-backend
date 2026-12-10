import { sendOk } from '../../utils/respond.js';
import * as service from './dashboards.service.js';

export async function reception(req, res) {
  sendOk(res, await service.reception());
}
