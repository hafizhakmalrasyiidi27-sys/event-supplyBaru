
import { AppError } from '../utils/app-error.mjs';
import { PasswordWorkBusyError } from '../utils/password-work-limiter.mjs';
import { normalizeEmail } from '../utils/auth-validation.mjs';
import { generateToken, hashToken } from '../utils/token.mjs';
import { mapPublicUser } from '../utils/user-mapper.mjs';

const DUPLICATE = Symbol('duplicate');
const INVALID = Symbol('invalid credentials');
const UNAUTHORIZED = Symbol('invalid context');
const ROLE = Symbol('invalid registration role');

const PUBLIC_ERRORS = new Map([
  [DUPLICATE, [409, 'Email already exists', 'EMAIL_ALREADY_EXISTS']],
  [INVALID, [401, 'Invalid credentials', 'INVALID_CREDENTIALS']],
  [UNAUTHORIZED, [401, 'Authentication required', 'UNAUTHORIZED']],
  [ROLE, [400, 'Validation failed', 'VALIDATION_ERROR']],
]);

function publicError(reason) {
  if (reason instanceof PasswordWorkBusyError) {
    return new AppError({ status: 503 });
  }

  const fields = PUBLIC_ERRORS.get(reason);
  if (!fields) return new AppError();

  const [status, publicMessage, publicCode] = fields;
  return new AppError({ status, publicMessage, publicCode });
}

function positiveId(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function sync(value) {
  if (value != null && typeof value.then === 'function') {
    Promise.resolve(value).catch(() => {});
    throw new TypeError('Synchronous repository result required');
  }
  return value;
}

function utc(ms) {
  if (!Number.isSafeInteger(ms) || ms < 0) {
    throw new RangeError('Invalid clock');
  }

  const iso = new Date(ms).toISOString();

  if (iso.length !== 24) {
    throw new RangeError('Unsupported UTC year');
  }

  return iso;
}

export function createAuthService({
  users,
  sessions,
  activityLogs,
  hashPassword,
  verifyPassword,
  dummyPasswordHash,
  runInTransaction,
  ttlSeconds = 86400,
  now = Date.now,
} = {}) {
  const methods = [
    users?.findUserByEmail,
    users?.findUserById,
    users?.createUser,
    users?.updateLastLogin,
    sessions?.createSession,
    sessions?.revokeSession,
    activityLogs?.createActivityLog,
    hashPassword,
    verifyPassword,
    runInTransaction,
    now,
  ];

  if (
    methods.some(method => typeof method !== 'function') ||
    typeof dummyPasswordHash !== 'string' ||
    !dummyPasswordHash.trim() ||
    !positiveId(ttlSeconds) ||
    !Number.isSafeInteger(ttlSeconds * 1000)
  ) {
    throw new TypeError('Invalid authentication service configuration');
  }

  function transaction(callback) {
    let open = true;
    let called = false;
    let value;

    try {
      const result = sync(runInTransaction(() => {
        if (!open || called) {
          throw new Error('Invalid transaction callback invocation');
        }

        called = true;
        value = callback();

        return value;
      }));

      if (!called || result !== value) {
        throw new Error('Invalid transaction result');
      }

      return result;
    } finally {
      open = false;
    }
  }

  function log(id, action, result) {
    const logId = sync(activityLogs.createActivityLog({
      actorId: id,
      targetUserId: id,
      action,
      result,
    }));

    if (!positiveId(logId)) {
      throw new Error('Activity write failed');
    }
  }

  function recordFailedAttempt(action) {
    if (!['REGISTER', 'LOGIN', 'LOGOUT'].includes(action)) {
      throw new TypeError('Invalid activity action');
    }

    try {
      transaction(() => log(null, action, 'FAILED'));
    } catch {
      // Kegagalan audit percobaan gagal tidak mengubah respons publik.
    }
  }

  async function audited(action, operation) {
    try {
      return await operation();
    } catch (reason) {
      recordFailedAttempt(action);
      throw publicError(reason);
    }
  }

  function register({
    name,
    email,
    password,
    phone = null,
    role = 'STUDENT',
  }) {
    return audited('REGISTER', async () => {
      if (role !== 'STUDENT' && role !== 'VENDOR') {
        throw ROLE;
      }

      const passwordHash = await hashPassword(password);

      if (typeof passwordHash !== 'string' || !passwordHash.trim()) {
        throw new Error();
      }

      return transaction(() => {
        let row;

        try {
          row = sync(users.createUser({
            name,
            email,
            passwordHash,
            phone,
            role,
          }));
        } catch (error) {
          if (error?.code === 'DUPLICATE_EMAIL') {
            throw DUPLICATE;
          }

          throw error;
        }

        const user = mapPublicUser(row);

        if (
          row.statusAkun !== 'ACTIVE' ||
          user.role !== role ||
          normalizeEmail(user.email) !== email
        ) {
          throw new Error();
        }

        log(user.id, 'REGISTER', 'SUCCESS');

        return user;
      });
    });
  }

  function login({ email, password }) {
    return audited('LOGIN', async () => {
      const initial = await users.findUserByEmail(email);

      const id = initial?.id;
      const storedHash = initial === null
        ? dummyPasswordHash
        : initial?.passwordHash;

      const active = initial?.statusAkun === 'ACTIVE';

      if (typeof storedHash !== 'string' || !storedHash.trim()) {
        throw new Error();
      }

      const verified = await verifyPassword(password, storedHash);

      if (typeof verified !== 'boolean') {
        throw new Error();
      }

      if (
        initial === null ||
        !verified ||
        !active ||
        !positiveId(id)
      ) {
        throw INVALID;
      }

      return transaction(() => {
        const fresh = sync(users.findUserByEmail(email));

        if (
          !fresh ||
          fresh.id !== id ||
          fresh.passwordHash !== storedHash ||
          fresh.statusAkun !== 'ACTIVE'
        ) {
          throw INVALID;
        }

        const user = mapPublicUser(fresh);

        if (normalizeEmail(user.email) !== email) {
          throw INVALID;
        }

        const ms = now();
        const timestamp = utc(ms);
        const expiresAt = utc(ms + ttlSeconds * 1000);

        const token = generateToken();

        const sessionId = sync(sessions.createSession({
          userId: id,
          tokenHash: hashToken(token),
          purpose: 'LOGIN',
          expiresAt,
        }));

        if (
          !positiveId(sessionId) ||
          sync(users.updateLastLogin(id, timestamp)) !== 1
        ) {
          throw new Error('Login write failed');
        }

        log(id, 'LOGIN', 'SUCCESS');

        return { token, user };
      });
    });
  }

  async function getCurrentUser(userId) {
    try {
      if (!positiveId(userId)) {
        throw UNAUTHORIZED;
      }

      const row = await users.findUserById(userId);

      if (!row || row.id !== userId || row.statusAkun !== 'ACTIVE') {
        throw UNAUTHORIZED;
      }

      return mapPublicUser(row);
    } catch (reason) {
      throw publicError(reason);
    }
  }

  function logout({ sessionId, userId }) {
    return audited('LOGOUT', () => {
      if (!positiveId(sessionId) || !positiveId(userId)) {
        throw UNAUTHORIZED;
      }

      return transaction(() => {
        const count = sync(
          sessions.revokeSession(sessionId, utc(now()))
        );

        if (count === 0) {
          throw UNAUTHORIZED;
        }

        if (count !== 1) {
          throw new Error('Revocation failed');
        }

        log(userId, 'LOGOUT', 'SUCCESS');

        return {};
      });
    });
  }

  return {
    register,
    login,
    getCurrentUser,
    logout,
    recordFailedAttempt,
  };
}
