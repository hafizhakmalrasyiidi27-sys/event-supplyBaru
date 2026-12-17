
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';

import express from 'express';

import {
  createAuthMiddleware,
} from '../middleware/auth.mjs';

import {
  errorHandler,
} from '../middleware/error-handler.mjs';

import {
  notFoundHandler,
} from '../middleware/not-found.mjs';

import {
  createAuthRouter,
} from '../routes/auth.routes.mjs';

import {
  createAuthService,
} from '../services/auth.service.mjs';

import {
  generateToken,
  hashToken,
} from '../utils/token.mjs';

const credentials = {
  email: 'demo@example.invalid',
  password: 'fictional-example-input',
};

const publicUser = {
  id: 1,
  email: credentials.email,
  name: 'Demo Student',
  role: 'STUDENT',
};

const now = () =>
  Date.parse('2026-01-01T00:00:00Z');

const unauthorized = {
  success: false,
  message: 'Authentication required',
  code: 'UNAUTHORIZED',
};

function createDependencies() {
  const state = {
    users: [],
    sessions: [],
    logs: [],
  };

  const users = {
    findUserByEmail: email =>
      state.users.find(user => user.email === email) ?? null,

    findUserById: id =>
      state.users.find(user => user.id === id) ?? null,

    createUser(data) {
      if (
        state.users.some(user => user.email === data.email)
      ) {
        throw Object.assign(
          new Error('Demo constraint detail'),
          { code: 'DUPLICATE_EMAIL' }
        );
      }

      const row = {
        ...data,
        statusAkun: 'ACTIVE',
        id: state.users.length + 1,
      };

      state.users.push(row);

      return row;
    },

    updateLastLogin(id, timestamp) {
      const row = users.findUserById(id);

      if (!row) return 0;

      row.lastLoginAt = timestamp;

      return 1;
    },
  };

  const sessions = {
    createSession(data) {
      const sessionId = state.sessions.length + 1;

      state.sessions.push({
        ...data,
        sessionId,
        revokedAt: null,
      });

      return sessionId;
    },

    findSessionByTokenHash(tokenHash) {
      const session = state.sessions.find(
        item => item.tokenHash === tokenHash
      );

      return session
        ? {
            ...session,
            user: users.findUserById(session.userId),
          }
        : null;
    },

    revokeSession(sessionId, timestamp) {
      const row = state.sessions.find(
        item =>
          item.sessionId === sessionId &&
          item.revokedAt === null
      );

      if (!row) return 0;

      row.revokedAt = timestamp;

      return 1;
    },
  };

  return {
    state,
    users,
    sessions,
    now,

    activityLogs: {
      createActivityLog: entry => state.logs.push(entry),
    },

    async hashPassword() {
      return 'fixture-stored-marker';
    },

    async verifyPassword(password, marker) {
      return (
        password === credentials.password &&
        marker === 'fixture-stored-marker'
      );
    },

    dummyPasswordHash: 'fixture-dummy-marker',

    runInTransaction(callback) {
      const snapshot = structuredClone(state);

      try {
        const result = callback();

        assert.notEqual(
          typeof result?.then,
          'function'
        );

        return result;
      } catch (error) {
        Object.assign(state, snapshot);

        throw error;
      }
    },
  };
}

async function start(t) {
  const deps = createDependencies();
  const app = express();

  app.use(express.json());

  app.use(
    '/api/auth',
    createAuthRouter({
      authService: createAuthService(deps),

      authenticate: createAuthMiddleware({
        sessionRepository: deps.sessions,
        now,
      }),
    })
  );

  app.use(notFoundHandler);
  app.use(errorHandler);

  const server = app.listen(0, '127.0.0.1');

  t.after(async () => {
    if (!server.listening) return;

    const closed = new Promise((resolve, reject) => {
      server.close(error =>
        error ? reject(error) : resolve()
      );
    });

    server.closeAllConnections();

    await closed;
  });

  await once(server, 'listening');

  async function request(
    path,
    {
      method = 'GET',
      token,
      json,
      raw,
    } = {}
  ) {
    const headers = {};

    if (token !== undefined) {
      headers.authorization = 'Bearer ' + token;
    }

    if (json !== undefined || raw !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    const response = await fetch(
      'http://127.0.0.1:' +
        server.address().port +
        '/api/auth' +
        path,
      {
        method,
        headers,
        body: raw ?? JSON.stringify(json),
        signal: AbortSignal.timeout(5000),
      }
    );

    return {
      status: response.status,
      json: await response.json(),
      headers: response.headers,
    };
  }

  return {
    deps,
    request,
  };
}

function register(request) {
  return request('/register', {
    method: 'POST',
    json: {
      ...credentials,
      name: publicUser.name,
    },
  });
}

async function login(request) {
  const result = await request('/login', {
    method: 'POST',
    json: credentials,
  });

  assert.equal(result.status, 200);

  const { token } = result.json.data;

  assert.match(
    token,
    /^[A-Za-z0-9_-]{43}$/
  );

  assert.deepEqual(result.json, {
    success: true,
    message: 'Login successful',
    data: {
      token,
      user: publicUser,
    },
  });

  return result;
}

test('register returns 201 and the duplicate constraint maps to 409', async t => {
  const { request } = await start(t);

  const created = await register(request);

  assert.equal(created.status, 201);

  assert.deepEqual(created.json, {
    success: true,
    message: 'Registration successful',
    data: publicUser,
  });

  const duplicate = await register(request);

  assert.equal(duplicate.status, 409);

  assert.deepEqual(duplicate.json, {
    success: false,
    message: 'Email already exists',
    code: 'EMAIL_ALREADY_EXISTS',
  });
});

test('login returns an opaque token and the repository retains its hash', async t => {
  const { request, deps } = await start(t);

  await register(request);

  const result = await login(request);

  assert.equal(
    result.headers.get('cache-control'),
    'no-store'
  );

  assert.equal(
    deps.state.sessions[0].tokenHash,
    hashToken(result.json.data.token)
  );
});

test('me without a token is rejected with a Bearer challenge', async t => {
  const { request } = await start(t);

  const result = await request('/me');

  assert.equal(result.status, 401);

  assert.deepEqual(
    result.json,
    unauthorized
  );

  assert.equal(
    result.headers.get('www-authenticate'),
    'Bearer'
  );
});

test('me with a valid token returns the public user', async t => {
  const { request } = await start(t);

  await register(request);

  const {
    json: {
      data: { token },
    },
  } = await login(request);

  const result = await request('/me', {
    token,
  });

  assert.equal(result.status, 200);

  assert.deepEqual(result.json, {
    success: true,
    message: 'Request completed successfully',
    data: publicUser,
  });
});

test('logout ignores a body session ID, then rejects reuse of the revoked token', async t => {
  const { request, deps } = await start(t);

  await register(request);

  const first = await login(request);
  const second = await login(request);

  const token = first.json.data.token;

  const result = await request('/logout', {
    method: 'POST',
    token,
    json: {
      sessionId: 2,
      userId: 99,
    },
  });

  assert.equal(result.status, 200);

  assert.deepEqual(result.json, {
    success: true,
    message: 'Logout successful',
    data: {},
  });

  assert.equal(
    (await request('/me', { token })).status,
    401
  );

  assert.equal(
    (
      await request('/me', {
        token: second.json.data.token,
      })
    ).status,
    200
  );

  const denied = await request('/logout', {
    method: 'POST',
    token,
  });

  assert.equal(denied.status, 401);

  assert.deepEqual(
    denied.json,
    unauthorized
  );

  assert.deepEqual(deps.state.logs.at(-1), {
    actorId: null,
    targetUserId: null,
    action: 'LOGOUT',
    result: 'FAILED',
  });
});

test('me rejects malformed and unknown tokens', async t => {
  const { request } = await start(t);

  for (const token of [
    'fixture-invalid-format',
    generateToken(),
  ]) {
    const result = await request('/me', {
      token,
    });

    assert.equal(result.status, 401);

    assert.deepEqual(
      result.json,
      unauthorized
    );
  }
});

test('me rejects a valid token with RESET purpose', async t => {
  const { request, deps } = await start(t);

  await register(request);

  const token = generateToken();

  deps.sessions.createSession({
    userId: 1,
    tokenHash: hashToken(token),
    purpose: 'RESET',
    expiresAt: '2026-01-02T00:00:00.000Z',
  });

  const result = await request('/me', {
    token,
  });

  assert.equal(result.status, 401);

  assert.deepEqual(
    result.json,
    unauthorized
  );
});

test('suspending the user blocks an existing session and new logins', async t => {
  const { request, deps } = await start(t);

  await register(request);

  const {
    json: {
      data: { token },
    },
  } = await login(request);

  deps.state.users[0].statusAkun = 'SUSPENDED';

  const me = await request('/me', {
    token,
  });

  assert.equal(me.status, 401);

  assert.deepEqual(
    me.json,
    unauthorized
  );

  const denied = await request('/login', {
    method: 'POST',
    json: credentials,
  });

  assert.equal(denied.status, 401);

  assert.deepEqual(denied.json, {
    success: false,
    message: 'Invalid credentials',
    code: 'INVALID_CREDENTIALS',
  });
});

test('malformed JSON and invalid fields use the existing 400 formats', async t => {
  const { request } = await start(t);

  const malformed = await request('/login', {
    method: 'POST',
    raw: '{"fixture": }',
  });

  assert.equal(malformed.status, 400);

  assert.deepEqual(malformed.json, {
    success: false,
    message: 'Invalid JSON request body',
    code: 'INVALID_JSON',
  });

  const invalid = await request('/login', {
    method: 'POST',
    json: {
      ...credentials,
      role: 'ADMIN',
    },
  });

  assert.equal(invalid.status, 400);

  assert.deepEqual(invalid.json, {
    success: false,
    message: 'Validation failed',
    code: 'VALIDATION_ERROR',
    errors: [
      {
        field: 'body',
        message: 'Request contains unsupported fields',
      },
    ],
  });
});

test('a session write failure returns generic 500 and releases no token', async t => {
  const { request, deps } = await start(t);

  await register(request);

  deps.sessions.createSession = () => {
    throw new Error('Demo repository detail');
  };

  const failed = await request('/login', {
    method: 'POST',
    json: credentials,
  });

  assert.equal(failed.status, 500);

  assert.deepEqual(failed.json, {
    success: false,
    message: 'Internal server error',
    code: 'INTERNAL_SERVER_ERROR',
  });

  assert.deepEqual(
    deps.state.sessions,
    []
  );
});