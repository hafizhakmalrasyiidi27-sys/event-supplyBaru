import { AppError } from '../utils/app-error.mjs';
import { hashToken, parseBearerToken } from '../utils/token.mjs';
import { mapPublicUser } from '../utils/user-mapper.mjs';

const UTC_TIMESTAMP =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;

export function rejectAuthentication(res, next) {
  res.set('WWW-Authenticate', 'Bearer');

  return next(new AppError({
    status: 401,
    publicMessage: 'Authentication required',
    publicCode: 'UNAUTHORIZED',
  }));
}

function readAuthorizationHeader(req) {
  const distinct = req.headersDistinct?.authorization;

  if (distinct !== undefined) {
    return Array.isArray(distinct) && distinct.length === 1
      ? distinct[0]
      : null;
  }

  return req.headers?.authorization;
}

function parseUtcTimestamp(value) {
  if (
    typeof value !== 'string' ||
    !UTC_TIMESTAMP.test(value)
  ) {
    return null;
  }

  const timestamp = Date.parse(value);

  if (!Number.isFinite(timestamp)) {
    return null;
  }

  const canonical = value.length === 20
    ? `${value.slice(0, -1)}.000Z`
    : value;

  return new Date(timestamp).toISOString() === canonical
    ? timestamp
    : null;
}

function readLoginSession(record) {
  if (
    record === null ||
    typeof record !== 'object' ||
    Array.isArray(record)
  ) {
    return null;
  }

  try {
    const {
      sessionId,
      userId,
      purpose,
      expiresAt,
      revokedAt,
      user
    } = record;

    if (
      !Number.isSafeInteger(sessionId) ||
      sessionId <= 0 ||
      !Number.isSafeInteger(userId) ||
      userId <= 0 ||
      user?.id !== userId ||
      purpose !== 'LOGIN' ||
      revokedAt !== null
    ) {
      return null;
    }

    const expiresAtMs = parseUtcTimestamp(expiresAt);

    if (
      expiresAtMs === null ||
      user.statusAkun !== 'ACTIVE'
    ) {
      return null;
    }

    const { role } = mapPublicUser(user);

    return {
      context: {
        sessionId,
        userId,
        role
      },
      expiresAtMs,
    };
  } catch {
    return null;
  }
}

export function createAuthMiddleware({
  sessionRepository,
  now = Date.now
} = {}) {
  if (
    typeof sessionRepository?.findSessionByTokenHash
      !== 'function'
  ) {
    throw new TypeError(
      'Session repository must provide findSessionByTokenHash'
    );
  }

  if (typeof now !== 'function') {
    throw new TypeError(
      'Authentication clock must be a function'
    );
  }

  return async function authenticate(req, res, next) {
    const token = parseBearerToken(
      readAuthorizationHeader(req)
    );

    if (token === null) {
      return rejectAuthentication(res, next);
    }

    let session;
    let nowMs;

    try {
      const record =
        await sessionRepository.findSessionByTokenHash(
          hashToken(token)
        );

      session = readLoginSession(record);

      if (session !== null) {
        nowMs = now();
      }
    } catch {
      return next(new AppError());
    }

    if (session === null) {
      return rejectAuthentication(res, next);
    }

    if (
      !Number.isSafeInteger(nowMs) ||
      nowMs < 0
    ) {
      return next(new AppError());
    }

    if (session.expiresAtMs <= nowMs) {
      return rejectAuthentication(res, next);
    }

    req.auth = Object.freeze(session.context);

    return next();
  };
}