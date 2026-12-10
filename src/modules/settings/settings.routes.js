import { Router } from 'express';
import * as controller from './settings.controller.js';

export const settingsRoutes = Router();

settingsRoutes.get('/', controller.get);
settingsRoutes.patch('/', controller.update);
