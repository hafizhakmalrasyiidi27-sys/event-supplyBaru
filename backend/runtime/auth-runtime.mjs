
import {
  hashPassword,
  verifyPassword,
  createDummyPasswordHash,
} from '../database/password.mjs';

import { createTransactionRunner } from '../database/transaction.mjs';
import { createUsersRepository } from '../repositories/users.mjs';
import { createSessionsRepository } from '../repositories/sessions.mjs';
import { createActivityLogsRepository } from '../repositories/activity-logs.mjs';
import { createAuthService } from '../services/auth.service.mjs';
import { createAuthMiddleware } from '../middleware/auth.mjs';
import { createAuthRateLimiters } from '../middleware/auth-rate-limit.mjs';
import { createPasswordWorkLimiter } from '../utils/password-work-limiter.mjs';

export async function createAuthRuntime({
  db,
  now = Date.now,
  passwordWorkLimiter = createPasswordWorkLimiter(),
} = {}) {
  const users = createUsersRepository(db);
  const sessions = createSessionsRepository(db);
  const activityLogs = createActivityLogsRepository(db);
  const runInTransaction = createTransactionRunner(db);

  const dummyPasswordHash = await passwordWorkLimiter.run(
    createDummyPasswordHash
  );

  const authService = createAuthService({
    users,
    sessions,
    activityLogs,
    runInTransaction,
    dummyPasswordHash,

    hashPassword: (plain) => passwordWorkLimiter.run(
      () => hashPassword(plain)
    ),

    verifyPassword: (plain, stored) => passwordWorkLimiter.run(
      () => verifyPassword(plain, stored)
    ),
  });

  const authenticate = createAuthMiddleware({
    sessionRepository: sessions,
    now,
  });

  const rateLimiters = createAuthRateLimiters();

  return { authService, authenticate, rateLimiters };
}
