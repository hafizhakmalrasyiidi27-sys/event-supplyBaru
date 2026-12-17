import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

import { createTransactionRunner } from '../database/transaction.mjs';
import { createActivityLogsRepository } from '../repositories/activity-logs.mjs';
import { createSessionsRepository } from '../repositories/sessions.mjs';
import { createUsersRepository } from '../repositories/users.mjs';
import { createVendorManagementRepository } from '../repositories/vendor-management.mjs';
import { createAdminUserService } from '../services/admin-user.service.mjs';
import { createAuthService } from '../services/auth.service.mjs';
import { AppError } from '../utils/app-error.mjs';

const SCHEMA = readFileSync(new URL('../database/schema.sql', import.meta.url), 'utf8');
const STAMP = '2026-12-16T10:30:00.123Z';
const NOW = Date.parse(STAMP);
const EXPIRED = '2026-12-15T00:00:00Z';
const FUTURE = '2026-12-17T00:00:00Z';
const SUSPEND = { accountStatus: 'SUSPENDED' };
const REACTIVATE = { accountStatus: 'ACTIVE' };

function connect(path = ':memory:') {
  return new DatabaseSync(path, { enableForeignKeyConstraints: true });
}

function setup(t, db) {
  if (!db) {
    db = connect();
    t.after(() => db.close());
    db.exec(SCHEMA);
  }
  const users = createUsersRepository(db);
  const sessions = createSessionsRepository(db);
  const service = createAdminUserService({ db, now: () => NOW });

  function addUser(label, role = 'STUDENT', { name = `Fixture ${label}`, phone = null } = {}) {
    return users.createUser({
      name, email: `${label}@example.invalid`, role, phone,
      passwordHash: 'fictional-hash-marker',
    });
  }

  function addSession(userId, label, purpose = 'LOGIN', expiresAt = FUTURE) {
    return sessions.createSession({
      userId, purpose, expiresAt,
      tokenHash: createHash('sha256').update(`fixture-session-${label}`).digest('hex'),
    });
  }

  function actor(label, role = 'ADMIN', purpose = 'LOGIN', expiresAt = FUTURE) {
    const { id: userId } = addUser(label, role);
    return Object.freeze({ userId, role, sessionId: addSession(userId, label, purpose, expiresAt) });
  }

  function audit() {
    return db.prepare(
      'SELECT actor_id, target_user_id, action, result FROM activity_logs ORDER BY log_id'
    ).all().map(row => ({ ...row }));
  }

  return { db, users, sessions, service, addUser, addSession, actor, audit };
}

function params(user) {
  return { id: String(user.id) };
}

function expectError(call, status, publicCode) {
  assert.throws(call, error => {
    assert.ok(error instanceof AppError);
    assert.equal(error.status, status);
    assert.equal(error.publicCode, publicCode);
    assert.equal(error.cause, undefined);
    return true;
  });
}

function event(admin, target, action) {
  return { actor_id: admin.userId, target_user_id: target.id, action, result: 'SUCCESS' };
}

test('directory pagination combines literal name or email with role and status filters', t => {
  const { service, users, actor, addUser } = setup(t);
  const admin = actor('admin');
  const byName = addUser('one', 'VENDOR', { name: 'Fixture MiXeD%_shop' });
  const byEmail = addUser('mixed%_two', 'VENDOR', { name: 'Different fixture' });
  addUser('mixedABthree', 'VENDOR');
  addUser('mixed%_student');
  const inactive = addUser('mixed%_inactive', 'VENDOR');
  users.updateAccountStatus(inactive.id, 'ACTIVE', 'SUSPENDED');

  const query = { search: '  MIXED%_ ', role: 'VENDOR', accountStatus: 'ACTIVE', limit: '1' };
  const first = service.listUsers(admin, query);
  assert.deepEqual(first.items.map(row => row.id), [byEmail.id]);
  assert.deepEqual(first.pagination, { page: 1, limit: 1, totalItems: 2, totalPages: 2 });
  assert.deepEqual(service.listUsers(admin, { ...query, page: '2' }).items.map(row => row.id), [byName.id]);
  assert.deepEqual(service.listUsers(admin, { ...query, page: '3' }), {
    items: [], pagination: { page: 3, limit: 1, totalItems: 2, totalPages: 2 },
  });
  assert.deepEqual(service.listUsers(admin, { search: 'No fixture match' }), {
    items: [], pagination: { page: 1, limit: 20, totalItems: 0, totalPages: 0 },
  });
});

test('directory and detail expose their exact DTO and nullable phone', t => {
  const { db, service, actor, addUser } = setup(t);
  const admin = actor('admin');
  const target = addUser('target', 'STUDENT', { phone: '+12025550123' });
  db.prepare('UPDATE users SET created_at = ? WHERE user_id = ?').run(STAMP, target.id);
  const expected = {
    id: target.id, name: target.name, email: target.email, role: 'STUDENT',
    accountStatus: 'ACTIVE', createdAt: STAMP, lastLoginAt: null,
  };
  assert.deepEqual(service.listUsers(admin, { role: 'STUDENT' }).items, [expected]);
  assert.deepEqual(service.getUserDetail(admin, params(target)), { ...expected, phone: '+12025550123' });
  assert.equal(service.getUserDetail(admin, params({ id: admin.userId })).phone, null);
});

test('malformed IDs, filters and status requests return safe 400 responses', t => {
  const { service, actor, addUser, audit } = setup(t);
  const admin = actor('admin');
  const target = addUser('target');

  for (const filter of [{ role: 'student' }, { page: ['1', '2'] }, { accountStatus: 'OTHER' }, { sort: 'email' }]) {
    expectError(() => service.listUsers(admin, filter), 400, 'VALIDATION_ERROR');
  }
  for (const path of [{}, { id: '0' }, { id: ['1'] }, { id: '9007199254740992' }]) {
    expectError(() => service.getUserDetail(admin, path), 400, 'VALIDATION_ERROR');
    expectError(() => service.updateUserStatus(admin, path, SUSPEND), 400, 'VALIDATION_ERROR');
  }
  for (const body of [
    null, {}, { accountStatus: 'DELETED' }, { ...SUSPEND, role: 'ADMIN' },
    { ...SUSPEND, userId: admin.userId }, { ...SUSPEND, password: 'fixture-marker' },
  ]) {
    expectError(() => service.updateUserStatus(admin, params(target), body), 400, 'VALIDATION_ERROR');
  }
  expectError(() => service.getUserDetail(admin, params(target), { ownerId: '1' }), 400, 'VALIDATION_ERROR');
  expectError(
    () => service.updateUserStatus(admin, params(target), SUSPEND, { ownerId: '1' }),
    400, 'VALIDATION_ERROR'
  );
  assert.deepEqual(audit(), []);
});

test('authorization checks precede reads and writes on the target', t => {
  const { db, users, sessions, service, actor, addUser, audit } = setup(t);
  const target = addUser('target');
  const guest = null;
  const student = actor('student', 'STUDENT');
  const vendor = actor('vendor', 'VENDOR');
  const revoked = actor('revoked');
  const expired = actor('expired', 'ADMIN', 'LOGIN', STAMP);
  const reset = actor('reset', 'ADMIN', 'RESET');
  const suspended = actor('suspended');
  const downgraded = actor('downgraded');
  sessions.revokeSession(revoked.sessionId, STAMP);
  db.prepare("UPDATE users SET status_akun = 'SUSPENDED' WHERE user_id = ?").run(suspended.userId);
  db.prepare("UPDATE users SET role = 'VENDOR' WHERE user_id = ?").run(downgraded.userId);

  for (const [auth, status] of [
    [guest, 401], [revoked, 401], [expired, 401], [reset, 401], [suspended, 401],
    [{ ...downgraded, userId: target.id }, 401], [downgraded, 403], [vendor, 403],
    [{ ...vendor, role: 'ADMIN' }, 403], [student, 403],
  ]) {
    const code = status === 401 ? 'UNAUTHORIZED' : 'FORBIDDEN';
    expectError(() => service.listUsers(auth), status, code);
    expectError(() => service.getUserDetail(auth, params(target)), status, code);
    expectError(() => service.updateUserStatus(auth, params(target), SUSPEND), status, code);
  }
  expectError(() => service.updateUserStatus(vendor, params({ id: vendor.userId }), SUSPEND),
    403, 'FORBIDDEN');
  assert.equal(users.findUserById(target.id).statusAkun, 'ACTIVE');
  assert.deepEqual(audit(), []);
});

test('ADMIN targets are protected on either transition, including self-mutation', t => {
  const { db, users, service, actor, addUser, audit } = setup(t);
  const admin = actor('admin');
  const active = addUser('other-admin', 'ADMIN');
  const suspended = addUser('legacy-admin', 'ADMIN');
  db.prepare("UPDATE users SET status_akun = 'SUSPENDED' WHERE user_id = ?").run(suspended.id);

  expectError(() => service.updateUserStatus(admin, params({ id: admin.userId }), SUSPEND),
    403, 'ADMIN_ACCOUNT_PROTECTED');
  expectError(() => service.updateUserStatus(admin, params(active), SUSPEND), 403, 'ADMIN_ACCOUNT_PROTECTED');
  expectError(() => service.updateUserStatus(admin, params(suspended), REACTIVATE), 403, 'ADMIN_ACCOUNT_PROTECTED');
  assert.equal(users.findUserById(admin.userId).statusAkun, 'ACTIVE');
  assert.equal(users.findUserById(active.id).statusAkun, 'ACTIVE');
  assert.equal(users.findUserById(suspended.id).statusAkun, 'SUSPENDED');
  assert.deepEqual(audit(), []);
});

test('missing target and repeated states return their RC.2 errors', t => {
  const { service, actor, addUser, audit } = setup(t);
  const admin = actor('admin');
  const target = addUser('target');
  expectError(() => service.getUserDetail(admin, { id: '999' }), 404, 'USER_NOT_FOUND');
  expectError(() => service.updateUserStatus(admin, { id: '999' }, SUSPEND), 404, 'USER_NOT_FOUND');
  expectError(() => service.updateUserStatus(admin, params(target), REACTIVATE),
    409, 'INVALID_ACCOUNT_STATUS_TRANSITION');
  service.updateUserStatus(admin, params(target), SUSPEND);
  expectError(() => service.updateUserStatus(admin, params(target), SUSPEND),
    409, 'INVALID_ACCOUNT_STATUS_TRANSITION');
  assert.deepEqual(audit(), [event(admin, target, 'USER_ACCOUNT_SUSPENDED')]);
});

test('suspension revokes all unrevoked LOGIN and RESET rows, including expired rows', t => {
  const { service, sessions, actor, addUser, addSession, audit } = setup(t);
  const admin = actor('admin');
  const target = addUser('student');
  const other = addUser('other');
  const unrevoked = [
    addSession(target.id, 'login'), addSession(target.id, 'reset', 'RESET'),
    addSession(target.id, 'expired-login', 'LOGIN', EXPIRED),
    addSession(target.id, 'expired-reset', 'RESET', EXPIRED),
  ];
  const alreadyRevoked = addSession(target.id, 'old');
  sessions.revokeSession(alreadyRevoked, EXPIRED);
  const untouched = addSession(other.id, 'untouched');
  const before = service.getUserDetail(admin, params(target));

  assert.deepEqual(service.updateUserStatus(admin, params(target), SUSPEND), { ...before, ...SUSPEND });
  for (const id of unrevoked) assert.equal(sessions.findSessionById(id).revokedAt, STAMP);
  assert.equal(sessions.findSessionById(alreadyRevoked).revokedAt, EXPIRED);
  assert.equal(sessions.findSessionById(untouched).revokedAt, null);
  assert.equal(sessions.findSessionById(admin.sessionId).revokedAt, null);
  assert.deepEqual(audit(), [event(admin, target, 'USER_ACCOUNT_SUSPENDED')]);
});

test('zero-session vendor suspension preserves store governance', t => {
  const { db, service, actor, addUser, audit } = setup(t);
  const admin = actor('admin');
  const owner = addUser('vendor', 'VENDOR');
  const vendors = createVendorManagementRepository(db);
  const row = vendors.createProfile(owner.id, {
    name: 'Fixture Store', verificationEvidence: 'Fixture reference',
  });
  vendors.updateVerification(row.id, {
    expectedStatus: 'PENDING', verificationStatus: 'VERIFIED',
    verifiedBy: admin.userId, verifiedAt: EXPIRED,
  });
  const before = vendors.findById(row.id);

  assert.equal(service.updateUserStatus(admin, params(owner), SUSPEND).accountStatus, 'SUSPENDED');
  assert.deepEqual(vendors.findById(row.id), {
    ...before, owner: { ...before.owner, accountStatus: 'SUSPENDED' },
  });
  assert.deepEqual(audit(), [event(admin, owner, 'USER_ACCOUNT_SUSPENDED')]);
});

test('reactivation leaves all revocations intact and rejects a repeated request', t => {
  const { service, sessions, actor, addUser, addSession, audit } = setup(t);
  const admin = actor('admin');
  const vendor = addUser('vendor', 'VENDOR');
  const login = addSession(vendor.id, 'vendor-login');
  const reset = addSession(vendor.id, 'vendor-reset', 'RESET');
  service.updateUserStatus(admin, params(vendor), SUSPEND);

  const active = service.updateUserStatus(admin, params(vendor), REACTIVATE);
  assert.equal(active.accountStatus, 'ACTIVE');
  assert.equal(active.role, 'VENDOR');
  for (const id of [login, reset]) assert.equal(sessions.findSessionById(id).revokedAt, STAMP);
  expectError(() => service.updateUserStatus(admin, params(vendor), REACTIVATE),
    409, 'INVALID_ACCOUNT_STATUS_TRANSITION');
  assert.deepEqual(audit(), [
    event(admin, vendor, 'USER_ACCOUNT_SUSPENDED'),
    event(admin, vendor, 'USER_ACCOUNT_REACTIVATED'),
  ]);
});

test('failed revocation rolls back the status and all session changes', t => {
  const { db, service, users, sessions, actor, addUser, addSession, audit } = setup(t);
  const admin = actor('admin');
  const target = addUser('target');
  const login = addSession(target.id, 'login');
  const reset = addSession(target.id, 'reset', 'RESET');
  db.exec(`CREATE TEMP TRIGGER fail_fixture_reset BEFORE UPDATE OF revoked_at ON sessions
    WHEN OLD.purpose = 'RESET'
    BEGIN SELECT RAISE(ABORT, 'fictional revoke failure'); END;`);

  expectError(() => service.updateUserStatus(admin, params(target), SUSPEND), 500, 'INTERNAL_SERVER_ERROR');
  assert.equal(users.findUserById(target.id).statusAkun, 'ACTIVE');
  assert.equal(sessions.findSessionById(login).revokedAt, null);
  assert.equal(sessions.findSessionById(reset).revokedAt, null);
  assert.deepEqual(audit(), []);
  assert.equal(db.isTransaction, false);
});

test('audit failure rolls back both directions and preserves earlier committed audits', t => {
  const { db, service, users, sessions, actor, addUser, addSession, audit } = setup(t);
  const admin = actor('admin');
  const target = addUser('target');
  const login = addSession(target.id, 'login');
  let failAudit = true;
  db.function('fixture_fail_audit', () => Number(failAudit));
  db.exec(`CREATE TEMP TRIGGER fail_fixture_audit BEFORE INSERT ON activity_logs
    WHEN fixture_fail_audit() = 1
    BEGIN SELECT RAISE(ABORT, 'fictional audit failure'); END;`);

  expectError(() => service.updateUserStatus(admin, params(target), SUSPEND), 500, 'INTERNAL_SERVER_ERROR');
  assert.equal(users.findUserById(target.id).statusAkun, 'ACTIVE');
  assert.equal(sessions.findSessionById(login).revokedAt, null);
  assert.deepEqual(audit(), []);

  failAudit = false;
  service.updateUserStatus(admin, params(target), SUSPEND);
  failAudit = true;
  expectError(() => service.updateUserStatus(admin, params(target), REACTIVATE), 500, 'INTERNAL_SERVER_ERROR');
  assert.equal(users.findUserById(target.id).statusAkun, 'SUSPENDED');
  assert.equal(sessions.findSessionById(login).revokedAt, STAMP);
  assert.deepEqual(audit(), [event(admin, target, 'USER_ACCOUNT_SUSPENDED')]);
});

test('failed authoritative DTO mapping rolls back status, revocations and written audit', t => {
  const { db, service, users, sessions, actor, addUser, addSession, audit } = setup(t);
  const admin = actor('admin');
  const target = addUser('target');
  const login = addSession(target.id, 'login');
  db.exec(`CREATE TEMP TRIGGER invalidate_fixture_dto AFTER INSERT ON activity_logs
    BEGIN UPDATE users SET nama = '' WHERE user_id = NEW.target_user_id; END;`);

  expectError(() => service.updateUserStatus(admin, params(target), SUSPEND), 500, 'INTERNAL_SERVER_ERROR');
  assert.deepEqual(users.findUserById(target.id), target);
  assert.equal(sessions.findSessionById(login).revokedAt, null);
  assert.deepEqual(audit(), []);
});

test('two SQLite writers cannot both suspend the same target', t => {
  const directory = mkdtempSync(join(tmpdir(), 'event-supply-b02-'));
  const path = join(directory, 'fixture.sqlite');
  let firstDb;
  let secondDb;
  t.after(() => {
    try {
      firstDb?.close();
    } finally {
      try {
        secondDb?.close();
      } finally {
        rmSync(directory, { recursive: true });
      }
    }
  });

  firstDb = connect(path);
  assert.equal(firstDb.prepare('PRAGMA journal_mode = WAL').get().journal_mode, 'wal');
  firstDb.exec(SCHEMA);
  secondDb = connect(path);
  secondDb.exec('PRAGMA busy_timeout = 0');
  const first = setup(t, firstDb);
  const second = setup(t, secondDb);
  const adminA = first.actor('admin-a');
  const adminB = second.actor('admin-b');
  const target = first.addUser('target');
  let attempts = 0;
  firstDb.function('fixture_compete', () => {
    attempts += 1;
    expectError(() => second.service.updateUserStatus(adminB, params(target), SUSPEND),
      500, 'INTERNAL_SERVER_ERROR');
    return 0;
  });
  firstDb.exec(`CREATE TEMP TRIGGER compete BEFORE UPDATE OF status_akun ON users
    BEGIN SELECT fixture_compete(); END;`);

  first.service.updateUserStatus(adminA, params(target), SUSPEND);
  assert.equal(attempts, 1);
  expectError(() => second.service.updateUserStatus(adminB, params(target), SUSPEND),
    409, 'INVALID_ACCOUNT_STATUS_TRANSITION');
  assert.deepEqual(second.audit(), [event(adminA, target, 'USER_ACCOUNT_SUSPENDED')]);
});

test('suspension during async password verification prevents new session issuance', async t => {
  const { db, users, sessions, service, actor, addUser, audit } = setup(t);
  const admin = actor('admin');
  const target = addUser('target');

  const authService = createAuthService({
    users,
    sessions,
    activityLogs: createActivityLogsRepository(db),
    hashPassword: async () => 'fictional-hash-marker',
    verifyPassword: async () => {
      await Promise.resolve();
      service.updateUserStatus(admin, params(target), SUSPEND);
      return true;
    },
    dummyPasswordHash: 'fictional-dummy-hash',
    runInTransaction: createTransactionRunner(db),
    now: () => NOW,
  });

  await assert.rejects(authService.login({
    email: target.email, password: 'fictional-example-input',
  }), { status: 401, publicCode: 'INVALID_CREDENTIALS' });

  assert.equal(users.findUserById(target.id).statusAkun, 'SUSPENDED');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?').get(target.id).n, 0);
  assert.deepEqual(audit(), [
    event(admin, target, 'USER_ACCOUNT_SUSPENDED'),
    { actor_id: null, target_user_id: null, action: 'LOGIN', result: 'FAILED' },
  ]);
});
