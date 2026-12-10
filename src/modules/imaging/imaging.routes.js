import { Router } from 'express';
import * as controller from './imaging.controller.js';

// Only the two reads so far: radiology needs them to verify the patient's identity.
export const imagingRequestRoutes = Router();

imagingRequestRoutes.get('/', controller.list);
imagingRequestRoutes.get('/:id', controller.getOne);
