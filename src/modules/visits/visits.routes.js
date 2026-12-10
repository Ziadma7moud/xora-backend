import { Router } from 'express';
import * as controller from './visits.controller.js';

export const visitRoutes = Router();

visitRoutes.get('/', controller.list);
visitRoutes.post('/', controller.open);
visitRoutes.get('/:id', controller.getOne);
visitRoutes.post('/:id/cancel', controller.cancel);
