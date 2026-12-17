import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

import { isImmediateTransactionActive } from '../database/transaction.mjs';
import { createSessionsRepository } from '../repositories/sessions.mjs';
import { createUsersRepository } from '../repositories/users.mjs';
import { createVendorManagementRepository } from '../repositories/vendor-management.mjs';
import { createAdminVendorService } from '../services/admin-vendor.service.mjs';
import { AppError } from '../utils/app-error.mjs';

const SCHEMA = readFileSync(new URL('../database/schema.sql', import.meta.url), 'utf8');
const NOW_ISO = '2026-12-16T10:30:00Z';
const NOW = Date.parse(NOW_ISO);
const EXPIRES = '2026-12-17T00:00:00Z';
const PRIVATE_EVIDENCE = 'Fictional private supplier reference';

function open(path = ':memory:') {
  return new DatabaseSync(path, { enableForeignKeyConstraints: true });
}

function seedTools(db) {
  const users = createUsersRepository(db);
  const sessions = createSessionsRepository(db);
  const vendors = createVendorManagementRepository(db);

  function user(label, values = {}) {
    return users.createUser({
      name: `Fixture ${label}`,
      email: `${label}@example.invalid`,
      role: 'VENDOR',
      passwordHash: 'fictional-password-hash',
      ...values,
    });
  }

  function auth(label, role = 'ADMIN', options = {}) {
    const account = user(label, { role });
    const sessionId = sessions.createSession({
      userId: account.id,
      tokenHash: createHash('sha256').update(`fictional-token-${label}`).digest('hex'),
      purpose: options.purpose ?? 'LOGIN',
      expiresAt: options.expiresAt ?? EXPIRES,
    });
    return { sessionId, userId: account.id, role };
  }

  function vendor(label, ownerValues = {}, profile = {}) {
    const owner = user(label, ownerValues);
    return vendors.createProfile(owner.id, {
      name: `Fixture store ${label}`,
      verificationEvidence: PRIVATE_EVIDENCE,
      ...profile,
    });
  }

  return { users, sessions, auth, vendor };
}

function setup(t) {
  const db = open();
  t.after(() => db.close());
  db.exec(SCHEMA);
  const seed = seedTools(db);
  const service = createAdminVendorService({ db, now: () => NOW });
  return { db, service, ...seed };
}

function expectError(call, status, publicCode, publicMessage) {
  assert.throws(call, error => {
    assert.ok(error instanceof AppError);
    assert.equal(error.status, status);
    assert.equal(error.publicCode, publicCode);
    assert.equal(error.publicMessage, publicMessage);
    assert.equal(error.message, publicMessage);
    assert.equal(error.cause, undefined);
    return true;
  });
}

test('empty directory returns the exact RC.2 defaults', t => {
  const { service, auth } = setup(t);
  assert.deepEqual(service.listVendors(auth('admin')), {
    items: [],
    pagination: { page: 1, limit: 20, totalItems: 0, totalPages: 0 },
  });
});

test('directory returns narrow DTO, descending IDs and filtered page totals', t => {
  const { db, service, auth, vendor } = setup(t);
  const admin = auth('admin');
  const first = vendor('first', {}, { address: 'Private fixture address' });
  const second = vendor('second', { phone: '+12025550123' });
  const before = db.prepare('SELECT total_changes() AS value').get().value;

  assert.deepEqual(service.listVendors(admin, { page: '1', limit: '1' }), {
    items: [{
      id: second.id,
      name: second.name,
      verificationStatus: 'PENDING',
      owner: {
        id: second.owner.id, name: second.owner.name,
        email: second.owner.email, accountStatus: 'ACTIVE',
      },
      verifiedAt: null,
    }],
    pagination: { page: 1, limit: 1, totalItems: 2, totalPages: 2 },
  });
  assert.deepEqual(service.listVendors(admin).items.map(row => row.id), [second.id, first.id]);
  assert.deepEqual(
    service.listVendors(admin, { page: '2', limit: '1' }).items.map(row => row.id),
    [first.id]
  );
  assert.equal(db.prepare('SELECT total_changes() AS value').get().value, before);
});

test('search ORs store, owner name, and email and ANDs both status filters', t => {
  const { db, service, auth, users, vendor } = setup(t);
  const admin = auth('admin');
  const store = vendor('first', {}, { name: 'Fixture TeAm store' });
  const name = vendor('second', { name: 'Team Owner Fixture' });
  const email = vendor('team-third', { name: 'Unrelated owner' }, { name: 'Unrelated store' });
  const rejected = vendor('team-rejected');
  const suspended = vendor('team-suspended');
  vendor('unmatched');
  db.prepare("UPDATE vendors SET status_verifikasi = 'REJECTED' WHERE vendor_id = ?").run(rejected.id);
  users.updateAccountStatus(suspended.owner.id, 'ACTIVE', 'SUSPENDED');

  const query = { search: '  TEAM ', verificationStatus: 'PENDING', accountStatus: 'ACTIVE', limit: '2' };
  assert.deepEqual(service.listVendors(admin, query).items.map(row => row.id), [email.id, name.id]);
  const pageTwo = service.listVendors(admin, { ...query, page: '2' });
  assert.deepEqual(pageTwo.items.map(row => row.id), [store.id]);
  assert.deepEqual(pageTwo.pagination, { page: 2, limit: 2, totalItems: 3, totalPages: 2 });
});

test('search treats punctuation literally and lowercases ASCII only', t => {
  const { service, auth, vendor } = setup(t);
  const admin = auth('admin');
  const literal = vendor('literal', {}, { name: "ÉQUIPE 50%_off \\ O'Neil -- note" });
  vendor('plain', {}, { name: 'Fixture 50XXoff' });

  for (const search of ['Équipe', '%', '_', '\\', "O'Neil -- note"]) {
    assert.deepEqual(service.listVendors(admin, { search }).items.map(row => row.id), [literal.id]);
  }
  for (const search of ['équipe', "O'Neil -- other"]) {
    assert.deepEqual(service.listVendors(admin, { search }).items, []);
  }
});

test('out-of-range pages preserve requested page and total', t => {
  const { service, auth, vendor } = setup(t);
  const admin = auth('admin');
  vendor('one');
  assert.deepEqual(service.listVendors(admin, { page: '3', limit: '1' }), {
    items: [],
    pagination: { page: 3, limit: 1, totalItems: 1, totalPages: 1 },
  });
  assert.deepEqual(service.listVendors(admin, { page: '3', limit: '1', search: 'Absent' }), {
    items: [],
    pagination: { page: 3, limit: 1, totalItems: 0, totalPages: 0 },
  });
});

test('detail returns only the admin DTO and preserves partial legacy approval', t => {
  const { db, service, auth, vendor } = setup(t);
  const admin = auth('admin');
  const row = vendor('detail', { phone: '+12025550123' }, {
    address: 'Fixture address', description: 'Fixture description',
  });
  db.prepare("UPDATE vendors SET status_verifikasi = 'VERIFIED', verified_at = ? WHERE vendor_id = ?")
    .run(NOW_ISO, row.id);

  assert.deepEqual(service.getVendorDetail(admin, { id: String(row.id) }), {
    id: row.id,
    name: row.name,
    address: 'Fixture address',
    description: 'Fixture description',
    verificationStatus: 'VERIFIED',
    verificationEvidence: PRIVATE_EVIDENCE,
    verifiedBy: null,
    verifiedAt: NOW_ISO,
    owner: {
      id: row.owner.id, name: row.owner.name, email: row.owner.email, phone: '+12025550123',
      role: 'VENDOR', accountStatus: 'ACTIVE',
    },
  });
});

test('detail masks recognized credentials and preserves stored and legacy null evidence', t => {
  const { db, service, auth, vendor } = setup(t);
  const admin = auth('admin');
  const row = vendor('legacy');
  const legacy = 'https://example.invalid/note?access_token=fixture-private-marker';
  const change = db.prepare('UPDATE vendors SET bukti_supplier = ? WHERE vendor_id = ?');

  change.run(legacy, row.id);
  assert.equal(service.getVendorDetail(admin, { id: String(row.id) }).verificationEvidence, null);
  assert.equal(db.prepare('SELECT bukti_supplier FROM vendors WHERE vendor_id = ?').get(row.id).bukti_supplier, legacy);
  change.run(null, row.id);
  assert.equal(service.getVendorDetail(admin, { id: String(row.id) }).verificationEvidence, null);
});

test('malformed, repeated and unsupported parameters return a safe 400', t => {
  const { service, auth } = setup(t);
  const admin = auth('admin');
  for (const query of [
    null, { page: ['1', '2'] }, { search: ['fixture'] }, { limit: '101' }, { page: '10001' },
    { verificationStatus: 'pending' }, { accountStatus: 'UNKNOWN' }, { sort: 'fixture' },
  ]) {
    expectError(() => service.listVendors(admin, query), 400, 'VALIDATION_ERROR', 'Validation failed');
  }

  for (const params of [null, {}, { id: '0' }, { id: '1e2' }, { id: ['1'] }, { id: '9007199254740992' }]) {
    expectError(() => service.getVendorDetail(admin, params), 400, 'VALIDATION_ERROR', 'Validation failed');
  }
  expectError(
    () => service.getVendorDetail(admin, { id: '1' }, { page: '1' }),
    400, 'VALIDATION_ERROR', 'Validation failed'
  );
});

test('a missing vendor returns 404 only to an authenticated admin', t => {
  const { service, auth } = setup(t);
  expectError(
    () => service.getVendorDetail(auth('admin'), { id: '999' }),
    404, 'VENDOR_NOT_FOUND', 'Vendor not found'
  );
  expectError(
    () => service.getVendorDetail(null, { id: '999' }),
    401, 'UNAUTHORIZED', 'Authentication required'
  );
});

test('both reads enforce current session, owner identity, account state and ADMIN role', t => {
  const { db, service, auth, vendor, sessions } = setup(t);
  const id = String(vendor('target').id);
  const revoked = auth('revoked');
  const expired = auth('expired', 'ADMIN', { expiresAt: NOW_ISO });
  const reset = auth('reset', 'ADMIN', { purpose: 'RESET' });
  const suspended = auth('suspended');
  const downgraded = auth('downgraded');
  const student = auth('student', 'STUDENT');
  const vendorActor = auth('vendor', 'VENDOR');

  sessions.revokeSession(revoked.sessionId, NOW_ISO);
  db.prepare("UPDATE users SET status_akun = 'SUSPENDED' WHERE user_id = ?").run(suspended.userId);
  db.prepare("UPDATE users SET role = 'VENDOR' WHERE user_id = ?").run(downgraded.userId);

  for (const [context, status] of [
    [null, 401], [{}, 401], [revoked, 401], [expired, 401], [reset, 401], [suspended, 401],
    [{ ...downgraded, userId: revoked.userId }, 401],
    [downgraded, 403], [student, 403], [vendorActor, 403], [{ ...vendorActor, role: 'ADMIN' }, 403],
  ]) {
    const [code, message] = status === 401
      ? ['UNAUTHORIZED', 'Authentication required']
      : ['FORBIDDEN', 'Access denied'];
    expectError(() => service.listVendors(context), status, code, message);
    expectError(() => service.getVendorDetail(context, { id }), status, code, message);
  }
});

test('SQLite and mapper failures become public-safe 500 responses', t => {
  const { db, service, auth, vendor } = setup(t);
  const admin = auth('admin');
  const row = vendor('bad-row');
  db.function('instr', (_text, _fragment) => {
    throw new Error('fictional database detail');
  });
  expectError(
    () => service.listVendors(admin, { search: 'fixture' }),
    500, 'INTERNAL_SERVER_ERROR', 'Internal server error'
  );

  db.prepare("UPDATE vendors SET nama_vendor = '' WHERE vendor_id = ?").run(row.id);
  expectError(
    () => service.getVendorDetail(admin, { id: String(row.id) }),
    500, 'INTERNAL_SERVER_ERROR', 'Internal server error'
  );
  assert.equal(db.isTransaction, false);
});

test('WAL serializes competing session revocation with the authorized directory read', t => {
  const directory = mkdtempSync(join(tmpdir(), 'event-supply-cp06-'));
  const path = join(directory, 'fixture.sqlite');
  let reader;
  let writer;
  t.after(() => {
    try {
      reader?.close();
    } finally {
      try {
        writer?.close();
      } finally {
        rmSync(directory, { recursive: true });
      }
    }
  });

  reader = open(path);
  assert.equal(reader.prepare('PRAGMA journal_mode = WAL').get().journal_mode, 'wal');
  reader.exec(SCHEMA);
  writer = open(path);
  writer.exec('PRAGMA busy_timeout = 0');

  const seed = seedTools(writer);
  const admin = seed.auth('admin');
  const row = seed.vendor('target');
  const service = createAdminVendorService({ db: reader, now: () => NOW });
  let competingAttempts = 0;

  reader.function('instr', (text, fragment) => {
    if (competingAttempts === 0) {
      competingAttempts += 1;
      assert.equal(isImmediateTransactionActive(reader), true);
      assert.throws(() => seed.sessions.revokeSession(admin.sessionId, NOW_ISO), {
        code: 'ERR_SQLITE_ERROR', errcode: 5,
      });
    }
    return text.indexOf(fragment) + 1;
  });

  assert.deepEqual(service.listVendors(admin, { search: 'target' }).items.map(item => item.id), [row.id]);
  assert.equal(competingAttempts, 1);
  assert.equal(seed.sessions.revokeSession(admin.sessionId, NOW_ISO), 1);
  expectError(() => service.listVendors(admin), 401, 'UNAUTHORIZED', 'Authentication required');
});
