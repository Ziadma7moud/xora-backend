import { Router } from 'express';
import * as controller from './activityLogs.controller.js';

export const activityLogRoutes = Router();

activityLogRoutes.get('/', controller.list);
