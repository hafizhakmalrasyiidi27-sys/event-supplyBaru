const LOGIN = new Set(['email', 'password']);
const REGISTER = new Set(['name', 'email', 'password', 'phone', 'role']);
const EMAIL_PATTERN = /^[^\s@\p{C}]+@[^\s@\p{C}]+\.[^\s@\p{C}]+$/u;

export function isValidEmail(value) {
  return typeof value === 'string' && value.length <= 254 && EMAIL_PATTERN.test(value);
}

export function normalizeEmail(value) {
  return value.replace(/[A-Z]/g, letter => letter.toLowerCase());
}

function isRegistrationEmail(value) {
  if (/[^\x21-\x7e]/.test(value)) return false;

  const [local, domain] = value.split('@');
  const labels = domain.split('.');
  const dotAtom = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/;
  const domainLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

  return local.length <= 64 && dotAtom.test(local) &&
    labels.every(label => domainLabel.test(label));
}

function validate(body, registration) {
  if (body === null || typeof body !== 'object' ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(body))) {
    return {
      data: null,
      errors: [{ field: 'body', message: 'Request body must be a JSON object' }],
    };
  }

  const errors = [];
  const add = (field, message) => errors.push({ field, message });
  const own = field => Object.hasOwn(body, field) ? body[field] : undefined;
  const allowed = registration ? REGISTER : LOGIN;

  if (Object.keys(body).some(field => !allowed.has(field))) {
    add('body', 'Request contains unsupported fields');
  }

  const rawEmail = own('email');
  const email = isValidEmail(rawEmail) && (!registration || isRegistrationEmail(rawEmail))
    ? normalizeEmail(rawEmail) : null;
  const password = own('password');

  if (email === null) add('email', 'A valid email is required');

  if (typeof password !== 'string' || password.length === 0) {
    add('password', 'Password is required');
  } else if (Buffer.byteLength(password, 'utf8') > 256) {
    add('password', 'Password exceeds the size limit');
  } else if (registration && Array.from(password).length < 15) {
    add('password', 'Password must contain at least 15 characters');
  }

  const data = { email, password };

  if (registration) {
    const rawName = own('name');
    const name = typeof rawName === 'string' ? rawName.trim() : '';
    const phone = Object.hasOwn(body, 'phone') ? body.phone : null;
    const role = Object.hasOwn(body, 'role') ? body.role : 'STUDENT';

    if (!name || /\p{Cc}/u.test(name)) add('name', 'A valid name is required');

    if (phone !== null && (typeof phone !== 'string' || !/^\+?[0-9]{7,15}$/.test(phone))) {
      add('phone', 'A valid phone number is required');
    }

    if (role !== 'STUDENT' && role !== 'VENDOR') {
      add('role', 'This role is unavailable for public registration');
    }

    Object.assign(data, { name, phone, role });
  }

  return { data: errors.length ? null : data, errors };
}

export const validateLogin = body => validate(body, false);
export const validateRegistration = body => validate(body, true);
