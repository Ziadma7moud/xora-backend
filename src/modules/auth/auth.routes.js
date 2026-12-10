import { Router } from 'express';
import * as controller from './auth.controller.js';

export const authRoutes = Router();

authRoutes.post('/login', controller.login);
authRoutes.post('/logout', controller.logout);
authRoutes.post('/forgot-password', controller.forgotPassword);
authRoutes.post('/reset-password', controller.resetPassword);
authRoutes.post('/accept-invite', controller.acceptInvite);
