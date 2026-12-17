import { AppError } from '../utils/app-error.mjs';
import { isValidRole } from '../utils/user-mapper.mjs';
import { rejectAuthentication } from './auth.mjs';

export function requireRoles(...allowedRoles) {
  if (
    allowedRoles.length === 0 ||
    allowedRoles.some((role) => !isValidRole(role))
  ) {
    throw new TypeError(
      'RBAC requires at least one valid role'
    );
  }

  const allowed = new Set(allowedRoles);

  return function authorize(req, res, next) {
    const auth = req.auth;

    if (
      auth === null ||
      typeof auth !== 'object' ||
      Array.isArray(auth)
    ) {
      return rejectAuthentication(res, next);
    }

    const { userId, sessionId, role } = auth;

    if (
      !Number.isSafeInteger(userId) ||
      userId <= 0 ||
      !Number.isSafeInteger(sessionId) ||
      sessionId <= 0 ||
      !isValidRole(role)
    ) {
      return rejectAuthentication(res, next);
    }

    if (!allowed.has(role)) {
      return next(new AppError({
        status: 403,
        publicMessage: 'Access denied',
        publicCode: 'FORBIDDEN',
      }));
    }

    return next();
  };
}