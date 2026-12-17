
import express from 'express';

import {
  createAuthController,
} from '../controllers/auth.controller.mjs';

import {
  createAuthRateLimiters,
} from '../middleware/auth-rate-limit.mjs';

export function createAuthRouter({
  authService,
  authenticate,
  rateLimiters = createAuthRateLimiters(),
}) {
  const router = express.Router();

  const controller = createAuthController({
    authService,
  });

  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    return next();
  });

  function auditRejectedLogout(error, req, res, next) {
    authService.recordFailedAttempt('LOGOUT');

    return next(error);
  }

  router.post(
    '/register',
    rateLimiters.register,
    controller.register
  );

  router.post(
    '/login',
    rateLimiters.login,
    controller.login
  );

  router.get(
    '/me',
    authenticate,
    controller.me
  );

  router.post(
    '/logout',
    authenticate,
    auditRejectedLogout,
    controller.logout
  );

  return router;
}