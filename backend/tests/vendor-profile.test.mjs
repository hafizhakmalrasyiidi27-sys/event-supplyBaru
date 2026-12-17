import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

import { createSessionsRepository } from '../repositories/sessions.mjs';
import { createUsersRepository } from '../repositories/users.mjs';
import { createVendorManagementRepository } from '../repositories/vendor-management.mjs';
import { createVendorProfileService } from '../services/vendor-profile.service.mjs';
import { AppError } from '../utils/app-error.mjs';

const SCHEMA = readFileSync(new URL('../database/schema.sql', import.meta.url), 'utf8');
const NOW_ISO = '2026-12-16T10:30:00.123Z';
const NOW = Date.parse(NOW_ISO);
const FUTURE = '2026-12-17T00:00:00Z';
const PROFILE = {
  name: 'Fixture Store',
  address: 'Fixture address',
  description: 'Fixture description',
  verificationEvidence: 'Fixture supplier reference',
};
const RESET = { verificationStatus: 'PENDING', verifiedBy: null, verifiedAt: null };
const CREATED = 'VENDOR_PROFILE_CREATED';
const UPDATED = 'VENDOR_PROFILE_UPDATED';
const REVIEW = 'VENDOR_VERIFICATION_REVIEW_REQUIRED';
const RESUBMITTED = 'VENDOR_PROFILE_RESUBMITTED';
const STATES = ['PENDING', 'VERIFIED', 'REJECTED', 'SUSPENDED'];

function setup(t) {
  const db = new DatabaseSync(':memory:', { enableForeignKeyConstraints: true });
  t.after(() => db.close());
  db.exec(SCHEMA);
  const users = createUsersRepository(db);
  const sessions = createSessionsRepository(db);
  const vendors = createVendorManagementRepository(db);
  const service = createVendorProfileService({ db, now: () => NOW });

  function createActor(label, role = 'VENDOR', expiresAt = FUTURE) {
    const user = users.createUser({
      name: `Fixture ${label}`,
      email: `${label}@example.invalid`,
      passwordHash: 'fictional-password-hash',
      phone: '+12025550123',
      role,
    });
    const sessionId = sessions.createSession({
      userId: user.id, purpose: 'LOGIN', expiresAt,
      tokenHash: createHash('sha256').update(`fictional-${label}`).digest('hex'),
    });
    return Object.freeze({ sessionId, userId: user.id, role });
  }

  function seedProfile(auth, state, approval = {}) {
    const { id } = vendors.createProfile(auth.userId, PROFILE);
    const { verifiedBy = null, verifiedAt = null } = approval;
    db.prepare(
      'UPDATE vendors SET status_verifikasi = ?, verified_by = ?, verified_at = ? WHERE vendor_id = ?'
    ).run(state, verifiedBy, verifiedAt, id);
    return vendors.findById(id);
  }

  function auditRows() {
    return db.prepare(
      'SELECT actor_id, target_user_id, action, result FROM activity_logs ORDER BY log_id'
    ).all().map(row => ({ ...row }));
  }

  return { db, users, sessions, vendors, service, createActor, seedProfile, auditRows };
}

function expectError(call, status, publicCode) {
  assert.throws(call, error => {
    assert.ok(error instanceof AppError);
    assert.equal(error.status, status);
    assert.equal(error.publicCode, publicCode);
    return true;
  });
}

function auditFor(auth, action) {
  return { actor_id: auth.userId, target_user_id: auth.userId, action, result: 'SUCCESS' };
}

test('creation persists default governance and returns exactly the owner DTO', t => {
  const { service, vendors, createActor, auditRows } = setup(t);
  const auth = createActor('owner');
  const other = createActor('other');
  const created = service.createOwnProfile(auth, {
    name: '  Fixture Store  ', verificationEvidence: '  Fixture reference  ',
  });

  assert.deepEqual(created, {
    id: vendors.findByOwnerId(auth.userId).id,
    name: 'Fixture Store', address: null, description: null,
    verificationEvidence: 'Fixture reference',
    ...RESET,
  });
  assert.deepEqual(service.getOwnProfile(auth), created);
  expectError(() => service.getOwnProfile(other), 404, 'VENDOR_PROFILE_NOT_FOUND');
  assert.deepEqual(auditRows(), [auditFor(auth, CREATED)]);
});

test('missing owned profile returns 404 for update and resubmission', t => {
  const { service, createActor, auditRows } = setup(t);
  const auth = createActor('missing');
  expectError(() => service.updateOwnProfile(auth, { name: 'Fixture' }), 404, 'VENDOR_PROFILE_NOT_FOUND');
  expectError(() => service.resubmitOwnProfile(auth, {}), 404, 'VENDOR_PROFILE_NOT_FOUND');
  assert.deepEqual(auditRows(), []);
});

test('SQLite duplicate ownership becomes the approved public conflict', t => {
  const { service, vendors, createActor, auditRows } = setup(t);
  const auth = createActor('duplicate');
  const created = service.createOwnProfile(auth, PROFILE);

  expectError(
    () => service.createOwnProfile(auth, { ...PROFILE, name: 'Second fixture' }),
    409, 'VENDOR_PROFILE_ALREADY_EXISTS'
  );
  assert.equal(vendors.findByOwnerId(auth.userId).name, created.name);
  assert.deepEqual(auditRows(), [auditFor(auth, CREATED)]);
});

test('request fields and mismatched sessions cannot select another owner', t => {
  const { service, vendors, createActor, seedProfile, auditRows } = setup(t);
  const own = createActor('first-owner');
  const other = createActor('second-owner');
  seedProfile(own, 'REJECTED');
  const protectedRow = seedProfile(other, 'REJECTED');

  expectError(() => service.createOwnProfile(own, { ...PROFILE, userId: other.userId }), 400, 'VALIDATION_ERROR');
  expectError(
    () => service.updateOwnProfile(own, { id: protectedRow.id, description: 'Fixture' }),
    400, 'VALIDATION_ERROR'
  );
  expectError(() => service.resubmitOwnProfile(own, { userId: other.userId }), 400, 'VALIDATION_ERROR');
  expectError(() => service.getOwnProfile({ ...own, userId: other.userId }), 401, 'UNAUTHORIZED');

  const result = service.updateOwnProfile(own, { description: 'Owned update' });
  assert.notEqual(result.id, protectedRow.id);
  assert.deepEqual(vendors.findByOwnerId(other.userId), protectedRow);
  assert.deepEqual(auditRows(), [auditFor(own, UPDATED)]);
});

test('invalid or stale actors cannot create, update or resubmit', t => {
  const { db, service, users, sessions, vendors, createActor, seedProfile, auditRows } = setup(t);
  const suspended = createActor('suspended');
  const revoked = createActor('revoked');
  const expired = createActor('expired', 'VENDOR', NOW_ISO);
  const changedRole = createActor('changed-role');
  const student = createActor('student', 'STUDENT');
  const owners = [suspended, revoked, expired, changedRole, student];
  for (const owner of owners) seedProfile(owner, 'REJECTED');

  users.updateAccountStatus(suspended.userId, 'ACTIVE', 'SUSPENDED');
  sessions.revokeSession(revoked.sessionId, NOW_ISO);
  db.prepare('UPDATE users SET role = ? WHERE user_id = ?').run('STUDENT', changedRole.userId);

  const before = owners.map(owner => vendors.findByOwnerId(owner.userId));
  for (const [auth, status, code] of [
    [null, 401, 'UNAUTHORIZED'],
    [suspended, 401, 'UNAUTHORIZED'],
    [revoked, 401, 'UNAUTHORIZED'],
    [expired, 401, 'UNAUTHORIZED'],
    [changedRole, 403, 'FORBIDDEN'],
    [student, 403, 'FORBIDDEN'],
  ]) {
    expectError(() => service.getOwnProfile(auth), status, code);
    expectError(() => service.createOwnProfile(auth, PROFILE), status, code);
    expectError(() => service.updateOwnProfile(auth, { description: 'Fixture' }), status, code);
    expectError(() => service.resubmitOwnProfile(auth, {}), status, code);
  }

  assert.deepEqual(owners.map(owner => vendors.findByOwnerId(owner.userId)), before);
  assert.deepEqual(auditRows(), []);
});

for (const state of STATES) {
  test(`${state} description changes preserve status, partial metadata, and omitted fields`, t => {
    const { service, vendors, createActor, seedProfile, auditRows } = setup(t);
    const auth = createActor('description');
    const approvals = state === 'PENDING' ? {} : { verifiedAt: NOW_ISO };
    const before = seedProfile(auth, state, approvals);

    const dto = service.updateOwnProfile(auth, { description: ' New description ' });

    assert.equal(dto.verificationStatus, state);
    assert.deepEqual(vendors.findByOwnerId(auth.userId), { ...before, description: 'New description' });
    assert.deepEqual(auditRows(), [auditFor(auth, UPDATED)]);
  });
}

for (const [field, value] of [
  ['name', 'Changed Fixture Store'],
  ['address', null],
  ['verificationEvidence', 'Changed fixture reference'],
]) {
  test(`VERIFIED material update of ${field} resets approval and records both actions`, t => {
    const { service, vendors, createActor, seedProfile, auditRows } = setup(t);
    const auth = createActor('verified');
    const admin = createActor('admin', 'ADMIN');
    const before = seedProfile(auth, 'VERIFIED', { verifiedBy: admin.userId, verifiedAt: NOW_ISO });

    const dto = service.updateOwnProfile(auth, { [field]: value });

    assert.equal(dto[field], value);
    assert.deepEqual(vendors.findByOwnerId(auth.userId), { ...before, [field]: value, ...RESET });
    assert.deepEqual(auditRows(), [auditFor(auth, UPDATED), auditFor(auth, REVIEW)]);
  });
}

test('material changes keep PENDING, REJECTED and SUSPENDED stores in their current state', t => {
  const { service, vendors, createActor, seedProfile, auditRows } = setup(t);
  const actors = [];
  for (const state of ['PENDING', 'REJECTED', 'SUSPENDED']) {
    const auth = createActor(state.toLowerCase());
    actors.push(auth);
    const approval = state === 'PENDING' ? {} : { verifiedAt: NOW_ISO };
    const before = seedProfile(auth, state, approval);
    const changes = { name: 'Updated store', address: 'New address', verificationEvidence: 'New fixture evidence' };
    const dto = service.updateOwnProfile(auth, changes);

    assert.equal(dto.verificationStatus, state);
    assert.deepEqual(vendors.findByOwnerId(auth.userId), { ...before, ...changes });
  }

  assert.deepEqual(auditRows(), actors.map(auth => auditFor(auth, UPDATED)));
});

test('normalized no-op preserves legacy values and performs no write or audit', t => {
  const { db, service, vendors, createActor, seedProfile, auditRows } = setup(t);
  let writes = 0;
  db.function('fixture_count_update', () => {
    writes += 1;
    return 0;
  });
  db.exec(`CREATE TEMP TRIGGER count_profile_update BEFORE UPDATE ON vendors
    BEGIN SELECT fixture_count_update(); END;`);
  for (const state of STATES) {
    const auth = createActor(state.toLowerCase());
    const row = seedProfile(auth, state, state === 'PENDING' ? {} : { verifiedAt: NOW_ISO });
    db.prepare('UPDATE vendors SET nama_vendor = ?, alamat = ?, deskripsi = ?, bukti_supplier = ? WHERE vendor_id = ?')
      .run(' Fixture Store ', ' \t ', ' Legacy description ', ' Fixture supplier reference ', row.id);

    const before = vendors.findByOwnerId(auth.userId);
    const writesBefore = writes;
    const dto = service.updateOwnProfile(auth, {
      name: 'Fixture Store', address: '', description: 'Legacy description', verificationEvidence: 'Fixture supplier reference',
    });
    assert.equal(writes, writesBefore);
    assert.equal(dto.address, null);
    assert.equal(dto.verificationStatus, state);
    assert.deepEqual(vendors.findByOwnerId(auth.userId), before);
  }
  assert.deepEqual(auditRows(), []);
});

test('REJECTED resubmission can reuse existing evidence and clears legacy approval', t => {
  const { service, vendors, createActor, seedProfile, auditRows } = setup(t);
  const auth = createActor('rejected');
  const row = seedProfile(auth, 'REJECTED', { verifiedAt: NOW_ISO });

  const dto = service.resubmitOwnProfile(auth, {});

  assert.deepEqual(vendors.findByOwnerId(auth.userId), { ...row, ...RESET });
  assert.equal(dto.verificationEvidence, row.verificationEvidence);
  assert.deepEqual(auditRows(), [auditFor(auth, RESUBMITTED)]);
  expectError(() => service.resubmitOwnProfile(auth, {}), 409, 'INVALID_VERIFICATION_TRANSITION');
});

test('REJECTED can repair missing evidence with PATCH and then resubmit', t => {
  const { db, service, createActor, seedProfile, auditRows } = setup(t);
  const auth = createActor('repair');
  const row = seedProfile(auth, 'REJECTED');
  db.prepare('UPDATE vendors SET bukti_supplier = NULL WHERE vendor_id = ?').run(row.id);

  assert.equal(service.getOwnProfile(auth).verificationEvidence, null);
  expectError(() => service.resubmitOwnProfile(auth, {}), 409, 'VERIFICATION_EVIDENCE_REQUIRED');
  const patched = service.updateOwnProfile(auth, { verificationEvidence: 'Replacement evidence' });
  assert.equal(patched.verificationStatus, 'REJECTED');
  const dto = service.resubmitOwnProfile(auth, {});
  assert.equal(dto.verificationStatus, 'PENDING');
  assert.equal(dto.verificationEvidence, 'Replacement evidence');
  assert.deepEqual(auditRows(), [auditFor(auth, UPDATED), auditFor(auth, RESUBMITTED)]);
});

test('only REJECTED can resubmit and the resubmission body is empty', t => {
  const { service, vendors, createActor, seedProfile, auditRows } = setup(t);
  for (const state of ['PENDING', 'VERIFIED', 'SUSPENDED']) {
    const auth = createActor(state.toLowerCase());
    const row = seedProfile(auth, state);
    expectError(() => service.resubmitOwnProfile(auth, {}), 409, 'INVALID_VERIFICATION_TRANSITION');
    assert.deepEqual(vendors.findByOwnerId(auth.userId), row);
  }

  const rejected = createActor('invalid-body');
  seedProfile(rejected, 'REJECTED');
  expectError(() => service.resubmitOwnProfile(rejected, { verificationEvidence: 'Inline evidence' }),
    400, 'VALIDATION_ERROR');
  assert.deepEqual(auditRows(), []);
});

test('resubmission rejects blank, oversized, control-character and credential-bearing legacy evidence', t => {
  const { db, service, vendors, createActor, seedProfile, auditRows } = setup(t);
  const auth = createActor('bad-evidence');
  const row = seedProfile(auth, 'REJECTED');
  const setEvidence = db.prepare('UPDATE vendors SET bukti_supplier = ? WHERE vendor_id = ?');
  for (const value of ['  ', 'a'.repeat(2001), 'bad\u0007text', 'https://example.invalid/?token=fixture']) {
    setEvidence.run(value, row.id);
    expectError(() => service.resubmitOwnProfile(auth, {}), 409, 'VERIFICATION_EVIDENCE_REQUIRED');
    assert.equal(vendors.findById(row.id).verificationEvidence, value);
    assert.equal(vendors.findById(row.id).verificationStatus, 'REJECTED');
  }
  assert.deepEqual(auditRows(), []);
});

test('profile writes reject explicit invalid evidence and recognized credential forms', t => {
  const { service, vendors, createActor, seedProfile, auditRows } = setup(t);
  const owner = createActor('credential-patch');
  const unregistered = createActor('credential-create');
  const row = seedProfile(owner, 'REJECTED');

  for (const verificationEvidence of [
    null, ' ', 'https://fixture:marker@example.invalid/note',
    'https://example.invalid/evidence?X-Amz-Signature=fixture',
    'Authorization: Bearer fixture-marker',
  ]) {
    expectError(() => service.createOwnProfile(unregistered, { ...PROFILE, verificationEvidence }),
      400, 'VALIDATION_ERROR');
    expectError(() => service.updateOwnProfile(owner, { verificationEvidence }), 400, 'VALIDATION_ERROR');
  }
  assert.deepEqual(vendors.findById(row.id), row);
  assert.equal(vendors.findByOwnerId(unregistered.userId), null);
  assert.deepEqual(auditRows(), []);
});

test('masked legacy evidence allows owner repair but cannot be resubmitted until replaced', t => {
  const { db, service, vendors, createActor, seedProfile, auditRows } = setup(t);
  const owner = createActor('legacy-evidence-owner');
  const other = createActor('legacy-evidence-other');
  const row = seedProfile(owner, 'REJECTED', { verifiedAt: NOW_ISO });
  const blocked = 'https://fixture:fixture-private-marker@example.invalid/reference';
  db.prepare('UPDATE vendors SET bukti_supplier = ? WHERE vendor_id = ?').run(blocked, row.id);

  const before = service.getOwnProfile(owner);
  assert.deepEqual(before, {
    id: row.id, ...PROFILE, verificationStatus: 'REJECTED',
    verifiedBy: null, verifiedAt: NOW_ISO, verificationEvidence: null,
  });
  expectError(() => service.getOwnProfile(other), 404, 'VENDOR_PROFILE_NOT_FOUND');
  expectError(() => service.updateOwnProfile({ ...other, userId: owner.userId }, {
    verificationEvidence: 'Fixture replacement',
  }), 401, 'UNAUTHORIZED');
  assert.throws(() => service.resubmitOwnProfile(owner, {}), {
    name: 'AppError',
    status: 409,
    publicCode: 'VERIFICATION_EVIDENCE_REQUIRED',
    message: 'Valid verification evidence is required',
  });
  assert.equal(vendors.findById(row.id).verificationEvidence, blocked);
  assert.deepEqual(auditRows(), []);

  const description = 'Fixture owner correction';
  const edited = service.updateOwnProfile(owner, { description });
  assert.deepEqual(edited, { ...before, description });
  assert.equal(vendors.findById(row.id).verificationEvidence, blocked);

  const verificationEvidence = 'Fixture replacement';
  const repaired = service.updateOwnProfile(owner, { verificationEvidence });
  assert.deepEqual(repaired, { ...edited, verificationEvidence });
  assert.equal(vendors.findById(row.id).verificationEvidence, verificationEvidence);
  assert.deepEqual(service.resubmitOwnProfile(owner, {}), { ...repaired, ...RESET });
  assert.deepEqual(auditRows(), [auditFor(owner, UPDATED), auditFor(owner, UPDATED), auditFor(owner, RESUBMITTED)]);
});

function mutationFixture(fixture, action) {
  const { service, createActor, seedProfile } = fixture;
  const auth = createActor('rollback-owner');
  if (action === CREATED) {
    return { auth, before: null, run: () => service.createOwnProfile(auth, PROFILE) };
  }
  if (action === RESUBMITTED) {
    const before = seedProfile(auth, 'REJECTED', { verifiedAt: NOW_ISO });
    return { auth, before, run: () => service.resubmitOwnProfile(auth, {}) };
  }
  const before = seedProfile(auth, 'VERIFIED', { verifiedAt: NOW_ISO });
  return { auth, before, run: () => service.updateOwnProfile(auth, { name: 'Rollback fixture' }) };
}

test('failure of any required audit rolls back creation, update, approval reset or resubmission', t => {
  for (const action of [CREATED, UPDATED, REVIEW, RESUBMITTED]) {
    const fixture = setup(t);
    const { db, vendors, auditRows } = fixture;
    const { auth, before, run } = mutationFixture(fixture, action);
    db.function('fixture_block_action', observed => Number(observed === action));
    db.exec(`CREATE TEMP TRIGGER reject_audit BEFORE INSERT ON activity_logs
      WHEN fixture_block_action(NEW.action) = 1
      BEGIN SELECT RAISE(ABORT, 'fictional audit detail'); END;`);

    expectError(run, 500, 'INTERNAL_SERVER_ERROR');
    assert.deepEqual(vendors.findByOwnerId(auth.userId), before);
    assert.deepEqual(auditRows(), []);
    assert.equal(db.isTransaction, false);
  }
});

test('failed DTO construction after audit rolls back writes and audit rows', t => {
  for (const action of [CREATED, UPDATED, RESUBMITTED]) {
    const fixture = setup(t);
    const { db, users, vendors, auditRows } = fixture;
    const { auth, before, run } = mutationFixture(fixture, action);
    const ownerBefore = users.findUserById(auth.userId);
    db.exec(`CREATE TEMP TRIGGER corrupt_fixture_owner AFTER INSERT ON activity_logs
      BEGIN UPDATE users SET nama = '' WHERE user_id = NEW.target_user_id; END;`);

    expectError(run, 500, 'INTERNAL_SERVER_ERROR');
    assert.deepEqual(users.findUserById(auth.userId), ownerBefore);
    assert.deepEqual(vendors.findByOwnerId(auth.userId), before);
    assert.deepEqual(auditRows(), []);
  }
});

test('a missing authoritative reread after audit rolls back the profile update', t => {
  const fixture = setup(t);
  const { db, vendors, auditRows } = fixture;
  const { auth, before, run } = mutationFixture(fixture, UPDATED);
  db.exec(`CREATE TEMP TRIGGER remove_fixture_profile AFTER INSERT ON activity_logs
    BEGIN DELETE FROM vendors WHERE user_id = NEW.target_user_id; END;`);

  expectError(run, 500, 'INTERNAL_SERVER_ERROR');
  assert.deepEqual(vendors.findByOwnerId(auth.userId), before);
  assert.deepEqual(auditRows(), []);
});
