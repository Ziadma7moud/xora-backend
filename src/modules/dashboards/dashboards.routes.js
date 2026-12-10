import { Router } from 'express';
import * as controller from './dashboards.controller.js';

export const dashboardRoutes = Router();

dashboardRoutes.get('/reception', controller.reception);
dashboardRoutes.get('/radiology', controller.radiology);
dashboardRoutes.get('/doctor', controller.doctor);
dashboardRoutes.get('/admin', controller.admin);
