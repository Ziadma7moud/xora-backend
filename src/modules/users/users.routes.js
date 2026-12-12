import { Router } from 'express';
import * as controller from './users.controller.js';

export const userRoutes = Router();

userRoutes.get('/', controller.list);
userRoutes.post('/', controller.create);
userRoutes.get('/:id', controller.getOne);
userRoutes.patch('/:id', controller.update);
userRoutes.patch('/:id/status', controller.setStatus);
userRoutes.post('/:id/unlock', controller.unlock);
