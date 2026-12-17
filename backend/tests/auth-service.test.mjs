
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAuthService } from '../services/auth.service.mjs';
import { hashToken } from '../utils/token.mjs';

const input = {
  name: 'Demo User',
  email: 'demo@example.invalid',
  password: 'fictional-example-input',
  role: 'STUDENT',
  phone: null,
};

const publicUser = {
  id: 1,
  name: input.name,
  email: input.email,
  role: input.role,
};

const nowMs = Date.parse('2026-01-01T00:00:00Z');

function fixture() {
  const state = {
    users: [],
    sessions: [],
    logs: [],
  };

  const checks = [];
  let inTransaction = false;

  const deps = {
    users: {
      findUserByEmail: email =>
        state.users.find(u => u.email === email) ?? null,

      findUserById: id =>
        state.users.find(u => u.id === id) ?? null,

      createUser(data) {
        assert.equal(inTransaction, true);

        if (state.users.some(u => u.email === data.email)) {
          throw Object.assign(
            new Error('Demo constraint detail'),
            { code: 'DUPLICATE_EMAIL' }
          );
        }

        const row = {
          ...data,
          id: state.users.length + 1,
          statusAkun: 'ACTIVE',
        };

        state.users.push(row);

        return row;
      },

      updateLastLogin(id, timestamp) {
        const row = state.users.find(u => u.id === id);

        if (!row) return 0;

        row.lastLoginAt = timestamp;

        return 1;
      },
    },

    sessions: {
      createSession(data) {
        const id = state.sessions.length + 1;

        state.sessions.push({
          ...data,
          sessionId: id,
          revokedAt: null,
        });

        return id;
      },

      revokeSession(id, timestamp) {
        const row = state.sessions.find(
          s => s.sessionId === id && s.revokedAt === null
        );

        if (!row) return 0;

        row.revokedAt = timestamp;

        return 1;
      },
    },

    activityLogs: {
      createActivityLog: entry => state.logs.push(entry),
    },

    async hashPassword(value) {
      await Promise.resolve();

      assert.equal(inTransaction, false);
      assert.equal(value, input.password);

      return 'fixture-stored-marker';
    },

    async verifyPassword(value, marker) {
      await Promise.resolve();

      assert.equal(inTransaction, false);

      checks.push(marker);

      return (
        value === input.password &&
        marker === 'fixture-stored-marker'
      );
    },

    dummyPasswordHash: 'fixture-dummy-marker',

    now: () => nowMs,

    runInTransaction(callback) {
      assert.equal(inTransaction, false);

      const snapshot = structuredClone(state);

      inTransaction = true;

      try {
        const result = callback();

        assert.notEqual(typeof result?.then, 'function');

        return result;
      } catch (error) {
        Object.assign(state, snapshot);
        throw error;
      } finally {
        inTransaction = false;
      }
    },
  };

  return {
    state,
    deps,
    checks,
    service: createAuthService(deps),
  };
}

function expectedLog(action, result, id = null) {
  return {
    actorId: id,
    targetUserId: id,
    action,
    result,
  };
}

test('registers STUDENT and VENDOR with async hashing and a public response', async () => {
  for (const role of ['STUDENT', 'VENDOR']) {
    const { state, service } = fixture();

    const user = await service.register({
      ...input,
      role,
    });

    assert.deepEqual(user, {
      ...publicUser,
      role,
    });

    assert.equal(
      state.users[0].passwordHash,
      'fixture-stored-marker'
    );

    assert.deepEqual(
      state.logs,
      [expectedLog('REGISTER', 'SUCCESS', 1)]
    );
  }
});

test('rejects ADMIN at the service boundary', async () => {
  const { state, service } = fixture();

  await assert.rejects(
    service.register({ ...input, role: 'ADMIN' }),
    { status: 400 }
  );

  assert.deepEqual(state.users, []);

  assert.deepEqual(
    state.logs,
    [expectedLog('REGISTER', 'FAILED')]
  );
});

test('uses the createUser duplicate code and never parses SQL text', async () => {
  const { service, state, deps } = fixture();

  await service.register(input);

  await assert.rejects(
    service.register(input),
    {
      status: 409,
      publicCode: 'EMAIL_ALREADY_EXISTS',
    }
  );

  deps.users.createUser = () => {
    throw new Error('UNIQUE demo internal text');
  };

  await assert.rejects(
    service.register(input),
    {
      status: 500,
      message: 'Internal server error',
    }
  );

  assert.equal(state.users.length, 1);
});

test('login persists only the token hash and updates UTC timestamps and audit', async () => {
  const { service, state } = fixture();

  await service.register(input);

  const login = await service.login(input);

  assert.deepEqual(login.user, publicUser);

  assert.deepEqual(
    Object.keys(login).sort(),
    ['token', 'user']
  );

  assert.deepEqual(state.sessions, [{
    sessionId: 1,
    userId: 1,
    purpose: 'LOGIN',
    revokedAt: null,
    tokenHash: hashToken(login.token),
    expiresAt: '2026-01-02T00:00:00.000Z',
  }]);

  assert.equal(
    state.users[0].lastLoginAt,
    '2026-01-01T00:00:00.000Z'
  );

  assert.equal(
    JSON.stringify(state).includes(login.token),
    false
  );

  assert.deepEqual(
    state.logs.at(-1),
    expectedLog('LOGIN', 'SUCCESS', 1)
  );
});

test('missing, wrong-password and suspended logins have identical public errors', async () => {
  const { state, checks, service } = fixture();

  const expected = {
    status: 401,
    publicCode: 'INVALID_CREDENTIALS',
    message: 'Invalid credentials',
  };

  await assert.rejects(
    service.login(input),
    expected
  );

  await service.register(input);

  await assert.rejects(
    service.login({
      ...input,
      password: 'fictional-wrong',
    }),
    expected
  );

  state.users[0].statusAkun = 'SUSPENDED';

  await assert.rejects(
    service.login(input),
    expected
  );

  assert.deepEqual(checks, [
    'fixture-dummy-marker',
    'fixture-stored-marker',
    'fixture-stored-marker',
  ]);

  assert.deepEqual(state.sessions, []);

  assert.deepEqual(
    state.logs.filter(log => log.action === 'LOGIN'),
    Array(3).fill(expectedLog('LOGIN', 'FAILED'))
  );
});

test('rechecks account identity, credentials and status after async verification', async () => {
  for (const change of [
    { passwordHash: 'fixture-changed' },
    { statusAkun: 'SUSPENDED' },
    { id: 2 },
  ]) {
    const { service, state, deps } = fixture();

    await service.register(input);

    deps.verifyPassword = async () => {
      await Promise.resolve();

      Object.assign(state.users[0], change);

      return true;
    };

    await assert.rejects(
      createAuthService(deps).login(input),
      { status: 401 }
    );

    assert.deepEqual(state.sessions, []);
  }
});

test('current user returns public fields and rejects missing or inactive users', async () => {
  const { service, state } = fixture();

  await service.register(input);

  assert.deepEqual(
    await service.getCurrentUser(1),
    publicUser
  );

  await assert.rejects(
    service.getCurrentUser(2),
    { status: 401 }
  );

  state.users[0].statusAkun = 'SUSPENDED';

  await assert.rejects(
    service.getCurrentUser(1),
    { status: 401 }
  );
});

test('logout revokes only the current session and audits the actor', async () => {
  const { service, state } = fixture();

  await service.register(input);
  await service.login(input);
  await service.login(input);

  assert.deepEqual(
    await service.logout({
      sessionId: 1,
      userId: 1,
    }),
    {}
  );

  assert.equal(
    state.sessions[0].revokedAt,
    '2026-01-01T00:00:00.000Z'
  );

  assert.equal(
    state.sessions[1].revokedAt,
    null
  );

  assert.deepEqual(
    state.logs.at(-1),
    expectedLog('LOGOUT', 'SUCCESS', 1)
  );
});

test('registration, login and logout roll back when success auditing fails', async () => {
  for (const action of ['REGISTER', 'LOGIN', 'LOGOUT']) {
    const { deps, state, service } = fixture();

    if (action !== 'REGISTER') {
      await service.register(input);
    }

    if (action === 'LOGOUT') {
      await service.login(input);
    }

    const before = structuredClone(state);

    const write = deps.activityLogs.createActivityLog;

    deps.activityLogs.createActivityLog = entry => {
      if (entry.result === 'SUCCESS') {
        throw new Error('Demo audit detail');
      }

      return write(entry);
    };

    const operation =
      action === 'REGISTER'
        ? service.register(input)
        : action === 'LOGIN'
          ? service.login(input)
          : service.logout({
              sessionId: 1,
              userId: 1,
            });

    await assert.rejects(
      operation,
      {
        status: 500,
        publicCode: 'INTERNAL_SERVER_ERROR',
      }
    );

    assert.deepEqual(state, {
      ...before,
      logs: [
        ...before.logs,
        expectedLog(action, 'FAILED'),
      ],
    });
  }
});

test('login rejects failed writes and a thenable returned inside the transaction', async () => {
  for (const fault of ['insert', 'update', 'async']) {
    const { deps, state, service } = fixture();

    await service.register(input);

    if (fault === 'insert') {
      deps.sessions.createSession = () => 0;
    }

    if (fault === 'update') {
      deps.users.updateLastLogin = () => 0;
    }

    if (fault === 'async') {
      deps.users.updateLastLogin = () => Promise.resolve(1);
    }

    await assert.rejects(
      service.login(input),
      { status: 500 }
    );

    assert.deepEqual(state.sessions, []);

    assert.equal(
      state.users[0].lastLoginAt,
      undefined
    );
  }
});

test('failure auditing is best effort and infrastructure details stay private', async () => {
  const { deps, service } = fixture();

  deps.activityLogs.createActivityLog = () => {
    throw new Error('Demo audit failure');
  };

  await assert.rejects(
    service.login(input),
    {
      status: 401,
      message: 'Invalid credentials',
    }
  );

  deps.users.findUserByEmail = () => {
    throw new Error('Demo repository failure');
  };

  await assert.rejects(
    service.login(input),
    {
      status: 500,
      message: 'Internal server error',
    }
  );
});

test('validates dependency configuration, custom TTL and UTC range', async () => {
  const { deps, state, service } = fixture();

  for (const change of [
    { users: {} },
    { verifyPassword: null },
    { dummyPasswordHash: '' },
    { ttlSeconds: -1 },
    { ttlSeconds: 1.2 },
    { ttlSeconds: Number.MAX_SAFE_INTEGER },
  ]) {
    assert.throws(
      () => createAuthService({
        ...deps,
        ...change,
      }),
      TypeError
    );
  }

  await service.register(input);

  await createAuthService({
    ...deps,
    ttlSeconds: 60,
  }).login(input);

  assert.equal(
    state.sessions[0].expiresAt,
    '2026-01-01T00:01:00.000Z'
  );

  await assert.rejects(
    createAuthService({
      ...deps,
      now: () => NaN,
    }).login(input),
    { status: 500 }
  );

  const lastMs = Date.parse('9999-12-31T23:59:59Z');

  await assert.rejects(
    createAuthService({
      ...deps,
      now: () => lastMs,
    }).login(input),
    { status: 500 }
  );

  assert.equal(state.sessions.length, 1);
});

test('rejects a transaction runner that defers the callback', async () => {
  const { deps, state } = fixture();

  const pending = [];

  deps.runInTransaction = callback => {
    pending.push(callback);

    return Promise.resolve();
  };

  await assert.rejects(
    createAuthService(deps).register(input),
    { status: 500 }
  );

  assert.equal(pending.length, 2);

  for (const callback of pending) {
    assert.throws(
      callback,
      /transaction callback/
    );
  }

  assert.deepEqual(state.users, []);
  assert.deepEqual(state.logs, []);
});