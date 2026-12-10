import { Router } from 'express';
import * as controller from './me.controller.js';

export const meRoutes = Router();

meRoutes.get('/', controller.getMe);
meRoutes.patch('/', controller.updateMe);
meRoutes.patch('/password', controller.changePassword);
