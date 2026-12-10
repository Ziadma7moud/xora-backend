import { Router } from 'express';
import * as controller from './dashboards.controller.js';

export const dashboardRoutes = Router();

dashboardRoutes.get('/reception', controller.reception);
