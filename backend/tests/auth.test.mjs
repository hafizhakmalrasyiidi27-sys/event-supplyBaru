import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  createAuthMiddleware
} from '../middleware/auth.mjs';

import { AppError } from '../utils/app-error.mjs';
import { hashToken } from '../utils/token.mjs';

const token = Buffer.alloc(32, 11)
  .toString('base64url');

const authorization = `Bearer ${token}`;
const nowMs = Date.parse('2026-01-01T12:00:00.000Z');

function createSession(overrides = {}, userOverrides = {}) {
  return {
    sessionId: 23,
    userId: 17,
    purpose: 'LOGIN',
    expiresAt: '2026-01-01T13:00:00Z',
    revokedAt: null,
    user: {
      id: 17,
      name: 'Demo Account',
      email: 'account-demo@event-supply.invalid',
      role: 'VENDOR',
      statusAkun: 'ACTIVE',
      ...userOverrides,
    },
    ...overrides,
  };
}

function createFixture({
  record = createSession(),
  headers = { authorization },
  headersDistinct,
  failure,
  now = () => nowMs,
} = {}) {
  const lookups = [];
  const nextCalls = [];
  const responseHeaders = new Map();
  const nextResult = Symbol('next result');

  const req = { headers, headersDistinct };

  const res = {
    set(name, value) {
      responseHeaders.set(name, value);
      return this;
    },
  };

  const authenticate = createAuthMiddleware({
    now,
    sessionRepository: {
      async findSessionByTokenHash(tokenHash) {
        lookups.push(tokenHash);

        if (failure !== undefined) {
          throw failure;
        }

        return record;
      },
    },
  });

  function next(...args) {
    nextCalls.push(args);
    return nextResult;
  }

  return {
    req,
    lookups,
    nextCalls,
    nextResult,
    responseHeaders,
    run: () => authenticate(req, res, next),
  };
}

async function assertRejected(options, status = 401) {
  const fixture = createFixture(options);
  const result = await fixture.run();

  assert.strictEqual(result, fixture.nextResult);
  assert.strictEqual(fixture.req.auth, undefined);
  assert.strictEqual(fixture.nextCalls.length, 1);
  assert.strictEqual(fixture.nextCalls[0].length, 1);

  const [error] = fixture.nextCalls[0];

  assert.ok(error instanceof AppError);
  assert.strictEqual(error.status, status);

  if (status === 401) {
    assert.strictEqual(
      error.publicMessage,
      'Authentication required'
    );

    assert.strictEqual(
      error.publicCode,
      'UNAUTHORIZED'
    );

    assert.strictEqual(
      fixture.responseHeaders.get('WWW-Authenticate'),
      'Bearer'
    );
  } else {
    assert.strictEqual(
      error.message,
      'Internal server error'
    );

    assert.strictEqual(
      error.publicMessage,
      'Internal server error'
    );

    assert.strictEqual(
      error.publicCode,
      'INTERNAL_SERVER_ERROR'
    );

    assert.strictEqual(fixture.responseHeaders.size, 0);
  }

  return fixture.lookups;
}

test('mencari sesi dengan hash dan memasang konteks autentikasi minimal', async () => {
  const fixture = createFixture({
    headersDistinct: {
      authorization: [authorization]
    },
    record: createSession(
      {
        token_hash: 'demo-token-hash',
        tokenHash: 'demo-token-hash-camel'
      },
      {
        password_hash: 'demo-password-hash',
        passwordHash: 'demo-password-hash-camel'
      },
    ),
  });

  assert.strictEqual(
    await fixture.run(),
    fixture.nextResult
  );

  assert.deepStrictEqual(
    fixture.lookups,
    [hashToken(token)]
  );

  assert.deepStrictEqual(fixture.nextCalls, [[]]);

  assert.deepStrictEqual(fixture.req.auth, {
    sessionId: 23,
    userId: 17,
    role: 'VENDOR',
  });

  assert.strictEqual(
    Object.isFrozen(fixture.req.auth),
    true
  );

  assert.strictEqual(fixture.responseHeaders.size, 0);
});

test('menolak kredensial hilang, rusak, dan ganda sebelum lookup', async () => {
  for (const options of [
    { headers: {} },
    {
      headers: {
        authorization: 'Bearer demo-invalid-format'
      }
    },
    {
      headers: {
        authorization: `${authorization}, ${authorization}`
      }
    },
    {
      headersDistinct: {
        authorization: [authorization, authorization]
      }
    },
  ]) {
    assert.deepStrictEqual(
      await assertRejected(options),
      []
    );
  }
});

test('menolak token yang tidak memiliki sesi', async () => {
  assert.deepStrictEqual(
    await assertRejected({ record: null }),
    [hashToken(token)]
  );
});

for (const [label, overrides] of [
  [
    'kedaluwarsa',
    { expiresAt: '2026-01-01T11:59:59Z' }
  ],
  [
    'tepat pada batas kedaluwarsa',
    { expiresAt: '2026-01-01T12:00:00.000Z' }
  ],
  [
    'dicabut',
    { revokedAt: '2026-01-01T11:30:00Z' }
  ],
  [
    'tanpa nilai pencabutan eksplisit',
    { revokedAt: undefined }
  ],
  [
    'bertujuan RESET',
    { purpose: 'RESET' }
  ],
]) {
  test(`menolak sesi ${label}`, async () => {
    await assertRejected({
      record: createSession(overrides)
    });
  });
}

test('menolak timestamp ambigu, bukan UTC, atau rusak', async () => {
  for (const expiresAt of [
    null,
    nowMs + 1,
    '2026-01-01 13:00:00',
    '2026-01-01T13:00:00+00:00',
    '2026-02-30T13:00:00Z',
  ]) {
    await assertRejected({
      record: createSession({ expiresAt })
    });
  }
});

test('menolak akun SUSPENDED, status tidak dikenal, dan role tidak valid', async () => {
  for (const userOverrides of [
    { statusAkun: 'SUSPENDED' },
    { statusAkun: 'UNKNOWN' },
    { role: 'OWNER' },
  ]) {
    await assertRejected({
      record: createSession({}, userOverrides)
    });
  }
});

test('menolak record rusak dan ID yang tidak konsisten', async () => {
  for (const record of [
    [],
    42,
    {},
    createSession({ sessionId: 0 }),
    createSession({
      sessionId: Number.MAX_SAFE_INTEGER + 1
    }),
    createSession({ userId: '17' }),
    createSession({}, { id: 18 }),
    createSession({ user: null }),
    createSession({}, { email: 'invalid-email' }),
  ]) {
    await assertRejected({ record });
  }
});

test('mengubah exception repository menjadi 500 generik', async () => {
  for (const failure of [
    new Error('Demo exception in fixture-only.db'),
    new AppError({
      status: 403,
      publicMessage: 'Demo repository detail',
      publicCode: 'DEMO_REPOSITORY_DETAIL',
    }),
  ]) {
    await assertRejected({ failure }, 500);
  }
});

test('menangani clock rusak sebagai error infrastruktur', async () => {
  await assertRejected({ now: () => NaN }, 500);

  await assertRejected({
    now() {
      throw new Error('Demo clock detail');
    },
  }, 500);
});

test('menolak kontrak dependency yang salah saat konfigurasi', () => {
  assert.throws(
    () => createAuthMiddleware(),
    TypeError
  );

  assert.throws(
    () => createAuthMiddleware({
      sessionRepository: {
        findSessionByTokenHash() {}
      },
      now: 123,
    }),
    TypeError
  );
});