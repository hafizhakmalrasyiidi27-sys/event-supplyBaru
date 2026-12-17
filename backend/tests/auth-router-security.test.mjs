
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';

import { createAuthRouter } from '../routes/auth.routes.mjs';
import { createAuthRateLimiters } from '../middleware/auth-rate-limit.mjs';
import { errorHandler } from '../middleware/error-handler.mjs';

async function fixture(t, options = {}) {
  const app = express();

  app.set('trust proxy', false);
  app.use(express.json());

  const calls = {
    login: 0,
    register: 0,
    failed: 0,
  };

  const authService = {
    async register(data) {
      calls.register += 1;

      return {
        id: calls.register,
        name: data.name,
        email: data.email,
        role: data.role,
      };
    },

    async login(data) {
      calls.login += 1;

      return {
        token: 'fixture-token',
        user: {
          id: 1,
          name: 'Test Student',
          email: data.email,
          role: 'STUDENT',
        },
      };
    },

    recordFailedAttempt() {
      calls.failed += 1;
    },
  };

  app.use(
    '/api/auth',
    createAuthRouter({
      authService,
      authenticate: (req, res, next) => next(),
      ...options,
    })
  );

  app.use(errorHandler);

  const server = app.listen(0, '127.0.0.1');

  await once(server, 'listening');

  t.after(async () => {
    const closed = new Promise((resolve, reject) => {
      server.close((error) =>
        error ? reject(error) : resolve()
      );
    });

    server.closeAllConnections();
    await closed;
  });

  const base = `http://127.0.0.1:${server.address().port}`;

  async function post(path, body) {
    const response = await fetch(
      `${base}/api/auth${path}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(5000),
      }
    );

    return {
      status: response.status,
      body: await response.json(),
      cacheControl: response.headers.get('cache-control'),
      retryAfter: response.headers.get('retry-after'),
    };
  }

  return { post, calls };
}

test('router blocks login before invoking authentication service', async (t) => {
  const { post, calls } = await fixture(t);

  const body = {
    email: 'student@example.com',
    password: 'fixture-password-only',
  };

  for (let i = 0; i < 5; i += 1) {
    const response = await post('/login', body);

    assert.equal(response.status, 200);
    assert.equal(response.cacheControl, 'no-store');
  }

  const blocked = await post('/login', body);

  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.code, 'RATE_LIMITED');
  assert.equal(blocked.cacheControl, 'no-store');
  assert.ok(Number(blocked.retryAfter) > 0);

  assert.equal(calls.login, 5);
});

test('router blocks excess registrations independently of login', async (t) => {
  const { post, calls } = await fixture(t, {
    rateLimiters: createAuthRateLimiters({
      now: () => 0,
    }),
  });

  for (let i = 0; i < 10; i += 1) {
    const response = await post('/register', {
      name: 'Test Student',
      email: `student${i}@example.com`,
      password: 'fixture-password-only',
      role: 'STUDENT',
    });

    assert.equal(response.status, 201);
    assert.equal(response.cacheControl, 'no-store');
  }

  const blocked = await post('/register', {
    name: 'Another Student',
    email: 'another@example.com',
    password: 'fixture-password-only',
    role: 'STUDENT',
  });

  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.code, 'RATE_LIMITED');
  assert.equal(blocked.retryAfter, '900');
  assert.equal(calls.register, 10);

  const login = await post('/login', {
    email: 'student@example.com',
    password: 'fixture-password-only',
  });

  assert.equal(login.status, 200);
  assert.equal(calls.login, 1);
});

test('invalid login requests count toward the rate limit', async (t) => {
  const { post, calls } = await fixture(t, {
    rateLimiters: createAuthRateLimiters({
      now: () => 0,
    }),
  });

  const body = {
    email: 'student@example.com',
  };

  for (let i = 0; i < 5; i += 1) {
    const response = await post('/login', body);

    assert.equal(response.status, 400);
    assert.equal(response.body.code, 'VALIDATION_ERROR');
    assert.equal(response.cacheControl, 'no-store');
  }

  const blocked = await post('/login', body);

  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.code, 'RATE_LIMITED');
  assert.equal(calls.login, 0);
  assert.equal(calls.failed, 5);
});