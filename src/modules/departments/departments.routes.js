import { Router } from 'express';
import * as controller from './departments.controller.js';

export const departmentRoutes = Router();

departmentRoutes.get('/', controller.list);
departmentRoutes.get('/overview', controller.overview);
