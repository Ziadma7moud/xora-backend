import { Router } from 'express';
import * as controller from './imaging.controller.js';

// /api/imaging-requests
export const imagingRequestRoutes = Router();

imagingRequestRoutes.get('/', controller.list);
imagingRequestRoutes.get('/:id', controller.getOne);
imagingRequestRoutes.post('/:id/verify', controller.verify);
imagingRequestRoutes.post('/:id/mismatch', controller.reportMismatch);
imagingRequestRoutes.post('/:id/notify-radiology', controller.notifyRadiology);
imagingRequestRoutes.post('/:id/new-image', controller.requestNewImage);
imagingRequestRoutes.post('/:id/images', controller.upload);
imagingRequestRoutes.get('/:id/analysis', controller.getAnalysis);
imagingRequestRoutes.post('/:id/analysis/retry', controller.retryAnalysis);
imagingRequestRoutes.post('/:id/analysis/escalate', controller.escalateAnalysis);

// /api/images
export const imageRoutes = Router();

imageRoutes.patch('/:id', controller.markReviewed);
imageRoutes.delete('/:id', controller.removeImage);

// /api/visits
export const visitImagingRoutes = Router();

visitImagingRoutes.post('/:id/imaging-requests', controller.order);
visitImagingRoutes.get('/:id/images', controller.visitImages);
visitImagingRoutes.get('/:id/analysis', controller.visitAnalysis);
