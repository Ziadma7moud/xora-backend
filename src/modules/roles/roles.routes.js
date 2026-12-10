import { Router } from 'express';
import * as controller from './roles.controller.js';

export const roleRoutes = Router();

roleRoutes.get('/', controller.list);
roleRoutes.patch('/:key', controller.update);
