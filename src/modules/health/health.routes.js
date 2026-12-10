import { Router } from 'express';
import { isDbConnected } from '../../config/db.js';
import { ApiError } from '../../utils/ApiError.js';
import { sendOk } from '../../utils/respond.js';

export const healthRoutes = Router();

// Not in the contract: for developers and monitoring.
healthRoutes.get('/', (req, res) => {
  if (!isDbConnected()) throw new ApiError(503, 'SERVER_ERROR', 'The database is not connected');
  sendOk(res, { status: 'ok', database: 'connected', uptimeSeconds: Math.floor(process.uptime()) });
});
