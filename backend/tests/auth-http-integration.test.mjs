
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { randomBytes, createHash } from 'node:crypto';

import { createApp } from '../app.mjs';
import { createAuthRuntime } from '../runtime/auth-runtime.mjs';
import { createAuthRouter } from '../routes/auth.routes.mjs';
import { createPasswordWorkLimiter } from '../utils/password-work-limiter.mjs';

async function fixture(t, options = {}) {
  const db = new DatabaseSync(':memory:');

  let server;

  t.after(async () => {
    try {
      if (server?.listening) {
        const closed = new Promise((resolve, reject) => {
          server.close((error) =>
            error ? reject(error) : resolve()
          );
        });

        server.closeAllConnections();
        await closed;
      }
    } finally {
      db.close();
    }
  });

  db.exec('PRAGMA foreign_keys = ON');

  db.exec(readFileSync(
    new URL('../database/schema.sql', import.meta.url),
    'utf8'
  ));

  const runtime = await createAuthRuntime({
    db,
    ...options,
  });

  const app = createApp({
    db,
    authRouter: createAuthRouter(runtime),
  });

  server = app.listen(0, '127.0.0.1');

  await once(server, 'listening');

  const base = `http://127.0.0.1:${server.address().port}`;

  async function request(method, path, options = {}) {
    const headers = {};

    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    if (options.token !== undefined) {
      headers.Authorization = `Bearer ${options.token}`;
    }

    const response = await fetch(
      `${base}/api/auth${path}`,
      {
        method,
        headers,
        body: options.body === undefined
          ? undefined
          : JSON.stringify(options.body),
        signal: AbortSignal.timeout(10000),
      }
    );

    return {
      status: response.status,
      body: await response.json(),
      cacheControl: response.headers.get('cache-control'),
      retryAfter: response.headers.get('retry-after'),
      challenge: response.headers.get('www-authenticate'),
    };
  }

  return { db, request };
}

function registration(overrides = {}) {
  return {
    name: 'HTTP Test Student',
    email: 'student@example.com',
    password: randomBytes(24).toString('hex'),
    role: 'STUDENT',
    ...overrides,
  };
}

function credentials(input) {
  return {
    email: input.email,
    password: input.password,
  };
}

test('actual HTTP authentication lifecycle with SQLite', async (t) => {
  const { db, request } = await fixture(t);

  const input = registration();

  const registered = await request('POST', '/register', {
    body: input,
  });

  assert.equal(registered.status, 201);
  assert.equal(registered.cacheControl, 'no-store');

  const user = registered.body.data;

  assert.deepEqual(
    Object.keys(user).sort(),
    ['email', 'id', 'name', 'role']
  );

  const savedUser = db.prepare(
    'SELECT password_hash FROM users WHERE user_id = ?'
  ).get(user.id);

  assert.match(savedUser.password_hash, /^scrypt\$v2\$/);
  assert.notEqual(savedUser.password_hash, input.password);

  const login = await request('POST', '/login', {
    body: credentials(input),
  });

  assert.equal(login.status, 200);
  assert.equal(login.cacheControl, 'no-store');

  const { token } = login.body.data;

  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(login.body.data.user, user);

  const tokenHash = createHash('sha256')
    .update(token)
    .digest('hex');

  const savedSession = db.prepare(
    'SELECT token_hash FROM sessions WHERE token_hash = ?'
  ).get(tokenHash);

  assert.equal(savedSession.token_hash, tokenHash);
  assert.notEqual(savedSession.token_hash, token);

  const unauthorized = await request('GET', '/me');

  assert.equal(unauthorized.status, 401);
  assert.equal(unauthorized.challenge, 'Bearer');

  const me = await request('GET', '/me', { token });

  assert.equal(me.status, 200);
  assert.deepEqual(me.body.data, user);

  const secondLogin = await request('POST', '/login', {
    body: credentials(input),
  });

  assert.equal(secondLogin.status, 200);

  const secondToken = secondLogin.body.data.token;

  assert.notEqual(secondToken, token);

  const logout = await request('POST', '/logout', {
    token,
  });

  assert.equal(logout.status, 200);

  const revoked = db.prepare(
    'SELECT revoked_at FROM sessions WHERE token_hash = ?'
  ).get(tokenHash);

  assert.notEqual(revoked.revoked_at, null);

  const reused = await request('GET', '/me', { token });

  assert.equal(reused.status, 401);

  const otherSession = await request('GET', '/me', {
    token: secondToken,
  });

  assert.equal(otherSession.status, 200);
});

test('registration enforces duplicate email and public roles', async (t) => {
  const { db, request } = await fixture(t);

  const input = registration();

  const first = await request('POST', '/register', {
    body: input,
  });

  assert.equal(first.status, 201);

  const duplicate = await request('POST', '/register', {
    body: {
      ...input,
      email: input.email.toUpperCase(),
    },
  });

  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.code, 'EMAIL_ALREADY_EXISTS');

  const admin = await request('POST', '/register', {
    body: registration({
      email: 'admin@example.com',
      role: 'ADMIN',
    }),
  });

  assert.equal(admin.status, 400);

  const vendor = await request('POST', '/register', {
    body: registration({
      email: 'vendor@example.com',
      role: 'VENDOR',
    }),
  });

  assert.equal(vendor.status, 201);
  assert.equal(vendor.body.data.role, 'VENDOR');

  assert.equal(
    db.prepare('SELECT COUNT(*) AS n FROM users').get().n,
    2
  );
});

test('unknown email and wrong password have identical HTTP errors', async (t) => {
  const { db, request } = await fixture(t);

  const input = registration();

  const registered = await request('POST', '/register', {
    body: input,
  });

  assert.equal(registered.status, 201);

  const wrongPassword = randomBytes(24).toString('hex');

  const wrong = await request('POST', '/login', {
    body: {
      email: input.email,
      password: wrongPassword,
    },
  });

  const missing = await request('POST', '/login', {
    body: {
      email: 'missing@example.com',
      password: wrongPassword,
    },
  });

  assert.equal(wrong.status, 401);
  assert.equal(missing.status, 401);
  assert.equal(wrong.body.code, 'INVALID_CREDENTIALS');
  assert.deepEqual(wrong.body, missing.body);

  assert.equal(
    db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n,
    0
  );
});

test('suspended accounts cannot log in or use existing sessions', async (t) => {
  const { db, request } = await fixture(t);

  const input = registration();

  const registered = await request('POST', '/register', {
    body: input,
  });

  assert.equal(registered.status, 201);

  const login = await request('POST', '/login', {
    body: credentials(input),
  });

  assert.equal(login.status, 200);

  const { token, user } = login.body.data;

  db.prepare(
    "UPDATE users SET status_akun = 'SUSPENDED' WHERE user_id = ?"
  ).run(user.id);

  const existing = await request('GET', '/me', {
    token,
  });

  assert.equal(existing.status, 401);

  const newLogin = await request('POST', '/login', {
    body: credentials(input),
  });

  assert.equal(newLogin.status, 401);
  assert.equal(newLogin.body.code, 'INVALID_CREDENTIALS');

  assert.equal(
    db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n,
    1
  );
});

test('actual login rate limiter blocks further attempts', async (t) => {
  const { db, request } = await fixture(t);

  const input = registration();

  const registered = await request('POST', '/register', {
    body: input,
  });

  assert.equal(registered.status, 201);

  const wrongPassword = randomBytes(24).toString('hex');

  for (let i = 0; i < 5; i += 1) {
    const response = await request('POST', '/login', {
      body: {
        email: input.email,
        password: wrongPassword,
      },
    });

    assert.equal(response.status, 401);
  }

  const blocked = await request('POST', '/login', {
    body: credentials(input),
  });

  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.code, 'RATE_LIMITED');
  assert.equal(blocked.cacheControl, 'no-store');
  assert.ok(Number(blocked.retryAfter) > 0);

  assert.equal(
    db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n,
    0
  );
});

test('password work overload returns generic HTTP 503 and recovers', async (t) => {
  const limiter = createPasswordWorkLimiter({
    maxConcurrent: 1,
    maxQueue: 0,
  });

  const { db, request } = await fixture(t, {
    passwordWorkLimiter: limiter,
  });

  const input = registration();

  let release;

  const hold = new Promise((resolve) => {
    release = resolve;
  });

  const running = limiter.run(() => hold);

  try {
    const blocked = await request('POST', '/register', {
      body: input,
    });

    assert.equal(blocked.status, 503);

    assert.deepEqual(blocked.body, {
      success: false,
      message: 'Internal server error',
      code: 'INTERNAL_SERVER_ERROR',
    });

    assert.equal(blocked.cacheControl, 'no-store');

    assert.equal(
      db.prepare('SELECT COUNT(*) AS n FROM users').get().n,
      0
    );
  } finally {
    release();
    await running;
  }

  const recovered = await request('POST', '/register', {
    body: input,
  });

  assert.equal(recovered.status, 201);
});

test('failed success audit rolls back login transaction', async (t) => {
  const { db, request } = await fixture(t);

  const input = registration();

  const registered = await request('POST', '/register', {
    body: input,
  });

  assert.equal(registered.status, 201);

  const userId = registered.body.data.id;

  const before = db.prepare(
    'SELECT last_login_at FROM users WHERE user_id = ?'
  ).get(userId);

  db.exec(`
    CREATE TRIGGER test_reject_login_audit
    BEFORE INSERT ON activity_logs
    WHEN NEW.action = 'LOGIN'
      AND NEW.result = 'SUCCESS'
    BEGIN
      SELECT RAISE(ABORT, 'fixture audit failure');
    END;
  `);

  const login = await request('POST', '/login', {
    body: credentials(input),
  });

  assert.equal(login.status, 500);

  assert.deepEqual(login.body, {
    success: false,
    message: 'Internal server error',
    code: 'INTERNAL_SERVER_ERROR',
  });

  assert.equal(
    db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n,
    0
  );

  const after = db.prepare(
    'SELECT last_login_at FROM users WHERE user_id = ?'
  ).get(userId);

  assert.equal(after.last_login_at, before.last_login_at);
});