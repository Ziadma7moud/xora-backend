import { Router } from 'express';
import * as controller from './stats.controller.js';

export const statsRoutes = Router();

statsRoutes.get('/', controller.get);
statsRoutes.get('/pdf', controller.pdf);
