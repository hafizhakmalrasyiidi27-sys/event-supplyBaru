import { isValidEmail } from './auth-validation.mjs';

const ROLES = new Set(['ADMIN', 'VENDOR', 'STUDENT']);

export function isValidRole(role) {
  return ROLES.has(role);
}

export function mapPublicUser(record) {
  if (
    record === null ||
    typeof record !== 'object' ||
    Array.isArray(record)
  ) {
    throw new TypeError('Invalid user record');
  }

  const { id, name, email, role } = record;

  if (
    !Number.isSafeInteger(id) ||
    id <= 0 ||
    typeof name !== 'string' ||
    name.trim().length === 0 ||
    !isValidEmail(email) ||
    !isValidRole(role)
  ) {
    throw new TypeError('Invalid user record');
  }

  return { id, name, email, role };
}