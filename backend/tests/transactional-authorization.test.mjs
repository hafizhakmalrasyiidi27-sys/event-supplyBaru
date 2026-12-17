import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

import { createTransactionRunner, isImmediateTransactionActive } from '../database/transaction.mjs';
import { createSessionsRepository } from '../repositories/sessions.mjs';
import { createUsersRepository } from '../repositories/users.mjs';
import { createVendorManagementRepository } from '../repositories/vendor-management.mjs';
import { createTransactionalAuthorization } from '../services/transactional-authorization.mjs';
import { AppError } from '../utils/app-error.mjs';

const SCHEMA = readFileSync(new URL('../database/schema.sql', import.meta.url), 'utf8');
const NOW_ISO = '2026-12-16T10:30:00.123Z';
const NOW = Date.parse(NOW_ISO);
const EXPIRES_AT = '2026-12-17T00:00:00Z';
const AUTH = Object.freeze({ sessionId: 12, userId: 8, role: 'ADMIN' });
const PROFILE = { name: 'Fixture Vendor', verificationEvidence: 'Fixture reference' };

function assertAppError(call, status) {
  const [code, message] = {
    401: ['UNAUTHORIZED', 'Authentication required'],
    403: ['FORBIDDEN', 'Access denied'],
    500: ['INTERNAL_SERVER_ERROR', 'Internal server error'],
  }[status];

  assert.throws(call, error => {
    assert.ok(error instanceof AppError);
    assert.equal(error.status, status);
    assert.equal(error.publicCode, code);
    assert.equal(error.publicMessage, message);
    assert.equal(error.message, message);
    assert.equal(error.cause, undefined);
    return true;
  });
}

function session(overrides = {}, user = {}) {
  return {
    sessionId: AUTH.sessionId,
    userId: AUTH.userId,
    purpose: 'LOGIN',
    expiresAt: EXPIRES_AT,
    revokedAt: null,
    user: { id: AUTH.userId, role: 'ADMIN', statusAkun: 'ACTIVE', ...user },
    ...overrides,
  };
}

function open(path = ':memory:') {
  return new DatabaseSync(path, { enableForeignKeyConstraints: true });
}

function fixture(t, { lookup = () => session(), now = () => NOW } = {}) {
  const db = open();
  t.after(() => db.close());
  let lookups = 0;
  const authorizeActor = createTransactionalAuthorization({
    db,
    now,
    sessionRepositoryFactory(connection) {
      assert.equal(connection, db);
      return {
        findSessionById(sessionId) {
          lookups += 1;
          return lookup(sessionId);
        },
      };
    },
  });

  const transaction = createTransactionRunner(db);
  return {
    db,
    authorizeActor,
    transaction,
    run: (auth = AUTH, role = 'ADMIN') => transaction(() => authorizeActor(auth, role)),
    lookups: () => lookups,
  };
}

test('returns only the verified actor identifiers and current role', (t) => {
  const { run, lookups } = fixture(t, {
    lookup(id) {
      assert.equal(id, AUTH.sessionId);
      return session({ tokenHash: 'fictional-session-marker' }, { passwordHash: 'fictional-user-marker' });
    },
  });

  const actor = run();
  assert.deepEqual(actor, AUTH);
  assert.notEqual(actor, AUTH);
  assert.ok(Object.isFrozen(actor));
  assert.equal(lookups(), 1);
});

test('malformed authentication context is rejected before reading sessions', (t) => {
  const { authorizeActor, run, lookups, transaction } = fixture(t);
  const throwing = {
    ...AUTH,
    get role() { throw new Error('fictional context detail'); },
  };

  for (const auth of [
    null, [], {}, 'fixture',
    { ...AUTH, sessionId: '12' },
    { ...AUTH, sessionId: 0 },
    { ...AUTH, userId: Number.MAX_SAFE_INTEGER + 1 },
    { ...AUTH, role: 'OWNER' },
    Object.create(AUTH),
    throwing,
  ]) {
    assertAppError(() => run(auth), 401);
  }
  assertAppError(() => transaction(() => authorizeActor(undefined, 'ADMIN')), 401);
  assert.equal(lookups(), 0);
});

test('missing sessions and malformed repository records return 401', (t) => {
  for (const record of [null, undefined, [], {}, session({ user: null }), session({ user: [] })]) {
    const { run } = fixture(t, { lookup: () => record });
    assertAppError(run, 401);
  }
});

test('session ID, owner ID, and nested user ID must agree with the context', (t) => {
  for (const record of [
    session({ sessionId: 13 }),
    session({ sessionId: '12' }),
    session({ userId: 99 }, { id: 99 }),
    session({}, { id: 99 }),
  ]) {
    const { run } = fixture(t, { lookup: () => record });
    assertAppError(run, 401);
  }
});

test('revoked, RESET, and malformed session states return 401', (t) => {
  for (const overrides of [
    { revokedAt: NOW_ISO }, { revokedAt: undefined }, { purpose: 'RESET' }, { purpose: 'OTHER' },
  ]) {
    const { run } = fixture(t, { lookup: () => session(overrides) });
    assertAppError(run, 401);
  }
});

test('valid UTC precision is accepted and expiry is exclusive', (t) => {
  const valid = fixture(t, { lookup: () => session({ expiresAt: '2026-12-16T10:30:00.124Z' }) });
  assert.deepEqual(valid.run(), AUTH);

  for (const expiresAt of [
    NOW_ISO, '2026-12-16T10:30:00.122Z', '2026-02-30T00:00:00Z',
    '2026-12-17T00:00:00+00:00', null,
  ]) {
    const { run } = fixture(t, { lookup: () => session({ expiresAt }) });
    assertAppError(run, 401);
  }
});

test('inactive accounts and invalid current roles return 401', (t) => {
  for (const user of [{ statusAkun: 'SUSPENDED' }, { statusAkun: 'UNKNOWN' }, { role: 'OWNER' }]) {
    const { run } = fixture(t, { lookup: () => session({}, user) });
    assertAppError(run, 401);
  }
});

test('current role controls 403 and a stale claim cannot inherit the new role', (t) => {
  const { run } = fixture(t, { lookup: () => session({}, { role: 'VENDOR' }) });

  assertAppError(() => run(AUTH, 'ADMIN'), 403);
  assertAppError(() => run(AUTH, 'VENDOR'), 401);
  assertAppError(() => run({ ...AUTH, role: 'VENDOR' }, 'ADMIN'), 403);
  assert.deepEqual(run({ ...AUTH, role: 'VENDOR' }, 'VENDOR'), { ...AUTH, role: 'VENDOR' });
});

test('invalid, throwing, or asynchronous clock results become generic 500', (t) => {
  for (const now of [
    () => NaN, () => -1, () => 1.5, () => String(NOW), () => Number.MAX_SAFE_INTEGER,
    () => { throw new Error('fictional clock detail'); },
    () => Promise.reject(new Error('fictional async clock detail')),
  ]) {
    const { run } = fixture(t, { now });
    assertAppError(run, 500);
  }
});

test('repository failures and thenables become generic 500 without running a custom then', (t) => {
  let thenCalls = 0;
  for (const lookup of [
    () => { throw new Error('fictional database detail'); },
    () => {
      throw new AppError({ status: 403, publicCode: 'FIXTURE', publicMessage: 'fictional detail' });
    },
    () => Promise.reject(new Error('fictional rejected repository result')),
    () => ({ then() { thenCalls += 1; } }),
  ]) {
    const { run } = fixture(t, { lookup });
    assertAppError(run, 500);
  }
  assert.equal(thenCalls, 0);
});

test('invalid configured dependencies and required roles are rejected', (t) => {
  const { db, run, lookups } = fixture(t);

  assert.throws(() => createTransactionalAuthorization(), TypeError);
  assert.throws(() => createTransactionalAuthorization({ db, now: async () => NOW }), TypeError);
  assert.throws(() => createTransactionalAuthorization({
    db, sessionRepositoryFactory: async () => ({}),
  }), TypeError);
  assert.throws(() => createTransactionalAuthorization({
    db, sessionRepositoryFactory: () => ({ async findSessionById() {} }),
  }), TypeError);
  assertAppError(() => run(AUTH, 'OWNER'), 500);
  assert.equal(lookups(), 0);
});

test('the guard accepts only the same connection under the service transaction runner', (t) => {
  const { db, authorizeActor, transaction, lookups } = fixture(t);
  const other = open();
  t.after(() => other.close());
  const otherTransaction = createTransactionRunner(other);

  assertAppError(() => authorizeActor(AUTH, 'ADMIN'), 500);
  db.exec('BEGIN IMMEDIATE');
  try {
    assertAppError(() => authorizeActor(AUTH, 'ADMIN'), 500);
  } finally {
    db.exec('ROLLBACK');
  }
  assertAppError(() => otherTransaction(() => authorizeActor(AUTH, 'ADMIN')), 500);
  assert.equal(lookups(), 0);

  transaction(() => {
    assert.equal(isImmediateTransactionActive(db), true);
    assert.deepEqual(authorizeActor(AUTH, 'ADMIN'), AUTH);
  });
  assert.equal(isImmediateTransactionActive(db), false);

  assertAppError(() => transaction(() => authorizeActor({ ...AUTH, sessionId: 0 }, 'ADMIN')), 401);
  assert.equal(isImmediateTransactionActive(db), false);
  assert.equal(db.isTransaction, false);
});

function seed(db, { purpose = 'LOGIN', expiresAt = EXPIRES_AT } = {}) {
  const users = createUsersRepository(db);
  const sessions = createSessionsRepository(db);
  const vendors = createVendorManagementRepository(db);
  const user = users.createUser({
    name: 'Fixture Actor',
    email: 'actor@example.invalid',
    passwordHash: 'fictional-password-hash',
    role: 'VENDOR',
  });
  const sessionId = sessions.createSession({
    userId: user.id,
    tokenHash: createHash('sha256').update('fictional-session-fixture').digest('hex'),
    purpose,
    expiresAt,
  });

  return { users, sessions, vendors, auth: { sessionId, userId: user.id, role: 'VENDOR' } };
}

function attemptProfileCreation(db, auth, vendors, options = {}) {
  const transaction = createTransactionRunner(db);
  const authorizeActor = createTransactionalAuthorization({ db, now: () => NOW, ...options });
  return transaction(() => {
    const actor = authorizeActor(auth, 'VENDOR');
    return vendors.createProfile(actor.userId, PROFILE);
  });
}

for (const [label, seedOptions, change, status] of [
  ['revoked', {}, ({ sessions, auth }) => sessions.revokeSession(auth.sessionId, NOW_ISO), 401],
  ['expired', { expiresAt: NOW_ISO }, () => {}, 401],
  ['RESET', { purpose: 'RESET' }, () => {}, 401],
  ['suspended', {}, ({ users, auth }) => users.updateAccountStatus(auth.userId, 'ACTIVE', 'SUSPENDED'), 401],
  ['role changed', {}, ({ auth }, db) => {
    db.prepare('UPDATE users SET role = ? WHERE user_id = ?').run('STUDENT', auth.userId);
  }, 403],
  ['wrong owner', {}, ({ auth }) => { auth.userId += 1; }, 401],
]) {
  test(`SQLite ${label} authorization prevents a protected write`, (t) => {
    const db = open();
    t.after(() => db.close());
    db.exec(SCHEMA);
    const seeded = seed(db, seedOptions);
    change(seeded, db);

    let inserts = 0;
    const writeProbe = {
      createProfile(...args) {
        inserts += 1;
        return seeded.vendors.createProfile(...args);
      },
    };
    assertAppError(() => attemptProfileCreation(db, seeded.auth, writeProbe), status);
    assert.equal(inserts, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS total FROM vendors').get().total, 0);
    assert.equal(isImmediateTransactionActive(db), false);
    assert.equal(db.isTransaction, false);
  });
}

test('WAL blocks a competing revocation between actor lookup and write', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'event-supply-cp04-'));
  const path = join(directory, 'fixture.sqlite');
  let db;
  let contender;
  t.after(() => {
    try {
      db?.close();
    } finally {
      try {
        contender?.close();
      } finally {
        rmSync(directory, { recursive: true });
      }
    }
  });

  db = open(path);
  assert.equal(db.prepare('PRAGMA journal_mode = WAL').get().journal_mode, 'wal');
  db.exec(SCHEMA);
  contender = open(path);
  contender.exec('PRAGMA busy_timeout = 0');
  const { auth, vendors } = seed(db);
  const competingSessions = createSessionsRepository(contender);

  const profile = attemptProfileCreation(db, auth, vendors, {
    sessionRepositoryFactory(connection) {
      const sessions = createSessionsRepository(connection);
      return {
        findSessionById(id) {
          assert.equal(connection, db);
          assert.equal(isImmediateTransactionActive(connection), true);
          const actorSession = sessions.findSessionById(id);
          assert.throws(() => competingSessions.revokeSession(id, NOW_ISO), {
            code: 'ERR_SQLITE_ERROR', errcode: 5,
          });
          return actorSession;
        },
      };
    },
  });
  assert.equal(profile.userId, auth.userId);
  assert.deepEqual(vendors.findByOwnerId(auth.userId), profile);
  assert.equal(competingSessions.revokeSession(auth.sessionId, NOW_ISO), 1);
  assertAppError(() => attemptProfileCreation(db, auth, vendors), 401);
});
