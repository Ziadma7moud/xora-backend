import { Router } from 'express';
import * as controller from './queue.controller.js';

export const queueRoutes = Router();

queueRoutes.get('/', controller.getQueue);
