
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { randomBytes, createHash } from 'node:crypto';

import { createAuthRuntime } from '../runtime/auth-runtime.mjs';
import { createPasswordWorkLimiter } from '../utils/password-work-limiter.mjs';

function fixture(t) {
  const db = new DatabaseSync(':memory:');

  t.after(() => db.close());

  db.exec('PRAGMA foreign_keys = ON');

  db.exec(readFileSync(
    new URL('../database/schema.sql', import.meta.url),
    'utf8'
  ));

  return db;
}

function registration() {
  return {
    name: 'Runtime Test Student',
    email: 'runtime@example.com',
    password: randomBytes(24).toString('hex'),
    role: 'STUDENT',
  };
}

test('runtime registers, logs in, authenticates and revokes a real SQLite session', async (t) => {
  const db = fixture(t);

  const {
    authService,
    authenticate,
    rateLimiters,
  } = await createAuthRuntime({ db });

  const input = registration();

  const user = await authService.register(input);

  assert.deepEqual(
    Object.keys(user).sort(),
    ['email', 'id', 'name', 'role']
  );

  const saved = db.prepare(
    'SELECT password_hash FROM users WHERE user_id = ?'
  ).get(user.id);

  assert.match(saved.password_hash, /^scrypt\$v2\$/);

  assert.notEqual(
    saved.password_hash,
    input.password
  );

  const { token, user: loggedIn } = await authService.login({
    email: input.email,
    password: input.password,
  });

  assert.deepEqual(loggedIn, user);

  const session = db.prepare(
    'SELECT token_hash FROM sessions WHERE user_id = ?'
  ).get(user.id);

  assert.equal(
    session.token_hash,
    createHash('sha256').update(token).digest('hex')
  );

  assert.notEqual(session.token_hash, token);

  const req = {
    headers: {
      authorization: `Bearer ${token}`,
    },
  };

  const res = { set() {} };

  let error;

  await authenticate(req, res, (value) => {
    error = value;
  });

  assert.equal(error, undefined);
  assert.equal(req.auth.userId, user.id);

  assert.deepEqual(
    await authService.getCurrentUser(user.id),
    user
  );

  await authService.logout(req.auth);

  await authenticate(
    { headers: req.headers },
    res,
    (value) => {
      error = value;
    }
  );

  assert.equal(error.status, 401);
  assert.equal(typeof rateLimiters.login, 'function');
  assert.equal(typeof rateLimiters.register, 'function');
});

test('unknown email and incorrect password return the same public error', async (t) => {
  const db = fixture(t);

  const { authService } = await createAuthRuntime({ db });

  const input = registration();

  await authService.register(input);

  const wrong = randomBytes(24).toString('hex');

  const invalid = (error) =>
    error.status === 401 &&
    error.publicCode === 'INVALID_CREDENTIALS';

  await assert.rejects(
    authService.login({
      email: input.email,
      password: wrong,
    }),
    invalid
  );

  await assert.rejects(
    authService.login({
      email: 'missing@example.com',
      password: wrong,
    }),
    invalid
  );

  assert.equal(
    db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n,
    0
  );
});

test('register and login share the same limiter and overload returns 503', async (t) => {
  const db = fixture(t);

  const limiter = createPasswordWorkLimiter({
    maxConcurrent: 1,
    maxQueue: 0,
  });

  const { authService } = await createAuthRuntime({
    db,
    passwordWorkLimiter: limiter,
  });

  const input = registration();

  let release;

  const hold = new Promise((resolve) => {
    release = resolve;
  });

  const running = limiter.run(() => hold);

  try {
    const busy = (error) =>
      error.status === 503 &&
      error.publicCode === 'INTERNAL_SERVER_ERROR';

    await assert.rejects(
      authService.register(input),
      busy
    );

    await assert.rejects(
      authService.login({
        email: input.email,
        password: input.password,
      }),
      busy
    );

    assert.equal(
      db.prepare('SELECT COUNT(*) AS n FROM users').get().n,
      0
    );

    assert.equal(
      db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n,
      0
    );
  } finally {
    release();
    await running;
  }

  const user = await authService.register(input);

  assert.equal(user.email, input.email);
});
