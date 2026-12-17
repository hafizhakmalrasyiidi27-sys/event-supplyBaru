import { types } from 'node:util';

import { isImmediateTransactionActive } from '../database/transaction.mjs';
import { createSessionsRepository } from '../repositories/sessions.mjs';
import { isValidUtcTimestamp } from '../repositories/utc-timestamp.mjs';
import { AppError } from '../utils/app-error.mjs';

const ROLES = new Set(['ADMIN', 'VENDOR', 'STUDENT']);
const MAX_DATE_MS = 8_640_000_000_000_000;

function unauthorized() {
  return new AppError({
    status: 401,
    publicMessage: 'Authentication required',
    publicCode: 'UNAUTHORIZED',
  });
}

function forbidden() {
  return new AppError({
    status: 403,
    publicMessage: 'Access denied',
    publicCode: 'FORBIDDEN',
  });
}

function isId(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readContext(auth) {
  try {
    if (!isRecord(auth) ||
        !['sessionId', 'userId', 'role'].every(key => Object.hasOwn(auth, key))) {
      return null;
    }

    const { sessionId, userId, role } = auth;
    if (!isId(sessionId) || !isId(userId) || !ROLES.has(role)) return null;
    return { sessionId, userId, role };
  } catch {
    return null;
  }
}

function requireSync(value) {
  if (types.isPromise(value)) {
    // Mark a rejected native Promise as handled. Never await it in the transaction.
    Promise.prototype.then.call(value, undefined, () => {});
    throw new AppError();
  }
  if (value != null && typeof value.then === 'function') throw new AppError();
  return value;
}

function readCurrentSession(repository, sessionId) {
  try {
    const record = requireSync(repository.findSessionById(sessionId));
    if (!isRecord(record)) return null;

    const { user, userId, purpose, revokedAt, expiresAt } = record;
    if (!isRecord(user)) return null;

    return {
      sessionId: record.sessionId,
      userId,
      purpose,
      revokedAt,
      expiresAt,
      actorId: user.id,
      role: user.role,
      statusAkun: user.statusAkun,
    };
  } catch {
    throw new AppError();
  }
}

function readNow(now) {
  let value;
  try {
    value = requireSync(now());
  } catch {
    throw new AppError();
  }

  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_DATE_MS) {
    throw new AppError();
  }
  return value;
}

export function createTransactionalAuthorization({
  db,
  now = Date.now,
  sessionRepositoryFactory = createSessionsRepository,
} = {}) {
  if (!db || typeof db.exec !== 'function' || typeof db.prepare !== 'function') {
    throw new TypeError('Transactional authorization requires a database connection');
  }
  if (typeof now !== 'function' || types.isAsyncFunction(now)) {
    throw new TypeError('Transactional authorization requires a synchronous clock');
  }
  if (typeof sessionRepositoryFactory !== 'function' || types.isAsyncFunction(sessionRepositoryFactory)) {
    throw new TypeError('Transactional authorization requires a synchronous repository factory');
  }

  const repository = requireSync(sessionRepositoryFactory(db));
  if (typeof repository?.findSessionById !== 'function' ||
      types.isAsyncFunction(repository.findSessionById)) {
    throw new TypeError('Session repository must provide synchronous findSessionById');
  }

  return function authorizeActor(auth, requiredRole) {
    if (!isImmediateTransactionActive(db) || !ROLES.has(requiredRole)) {
      throw new AppError();
    }

    const context = readContext(auth);
    if (!context) throw unauthorized();

    const session = readCurrentSession(repository, context.sessionId);
    if (!session ||
        session.sessionId !== context.sessionId ||
        session.userId !== context.userId ||
        session.actorId !== context.userId ||
        session.purpose !== 'LOGIN' ||
        session.revokedAt !== null ||
        session.statusAkun !== 'ACTIVE' ||
        !ROLES.has(session.role) ||
        !isValidUtcTimestamp(session.expiresAt)) {
      throw unauthorized();
    }

    const expiresAtMs = Date.parse(session.expiresAt);
    if (!Number.isFinite(expiresAtMs) || expiresAtMs <= readNow(now)) {
      throw unauthorized();
    }

    if (session.role !== requiredRole) throw forbidden();
    if (session.role !== context.role) throw unauthorized();

    return Object.freeze({
      sessionId: context.sessionId,
      userId: context.userId,
      role: session.role,
    });
  };
}
