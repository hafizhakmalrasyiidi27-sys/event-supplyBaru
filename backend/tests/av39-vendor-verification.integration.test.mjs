import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, rmdirSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

import { createApp } from '../app.mjs';
import { MIGRATIONS, migrateDatabase } from '../database/migrate.mjs';
import { isImmediateTransactionActive } from '../database/transaction.mjs';
import { createAuthMiddleware } from '../middleware/auth.mjs';
import { createSessionsRepository } from '../repositories/sessions.mjs';
import { createManagementRuntime } from '../runtime/management-runtime.mjs';
import { generateToken, hashToken } from '../utils/token.mjs';

const NOW = '2026-12-18T08:00:00.000Z';
const EXPIRES = '2026-12-19T08:00:00.000Z';
const EVIDENCE = 'Fixture review <equipment> ☃';
const schemaV0 = readFileSync(new URL('../database/test-fixtures/schema-v0.sql', import.meta.url), 'utf8');
const origin = 'http://localhost:5173';
const now = () => Date.parse(NOW);

function config() {
  return { AV39_ETAG_KEY: randomBytes(32).toString('base64url'), AV39_ETAG_EPOCH: 'fixture-epoch-one' };
}

function user(db, label, role) {
  return db.prepare("INSERT INTO users(nama,email,password_hash,role) VALUES (?,?,'fixture',?)")
    .run(label, `${label}@example.invalid`, role).lastInsertRowid;
}

function actor(db, label, role) {
  const userId = user(db, label, role);
  const token = generateToken();
  const sessionId = createSessionsRepository(db).createSession({
    userId, tokenHash: hashToken(token), purpose: 'LOGIN', expiresAt: EXPIRES,
  });
  return { userId, sessionId, token };
}

function vendor(db, label = 'supplier', evidence = EVIDENCE) {
  const ownerId = user(db, label, 'VENDOR');
  const id = db.prepare('INSERT INTO vendors(user_id,nama_vendor,bukti_supplier) VALUES (?,?,?)')
    .run(ownerId, 'Fixture equipment', evidence).lastInsertRowid;
  return { id, ownerId, url: `/api/admin/vendors/${id}` };
}

async function fixture(t, mode = 'fresh') {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let store;
  if (mode === 'migrated' || mode === 'v1') {
    db.exec(schemaV0);
    await migrateDatabase(db, { migrations: MIGRATIONS.slice(0, 1) });
    store = vendor(db);
  }
  if (mode !== 'v1') await migrateDatabase(db);
  store ??= vendor(db);
  return { db, store, admin: actor(db, 'review-admin', 'ADMIN') };
}

async function start(t, db, environment, { approved = true, clock = now, afterAuthenticate } = {}) {
  const authenticate = createAuthMiddleware({ sessionRepository: createSessionsRepository(db), now });
  const management = createManagementRuntime({
    db, now: clock, approvals: { vendorVerification: approved }, av39Environment: environment,
    authenticate: afterAuthenticate ? (req, res, next) => authenticate(req, res, error => {
      if (!error) afterAuthenticate(req);
      next(error);
    }) : authenticate,
  });
  const server = createApp({ db, ...management }).listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
    server.closeAllConnections();
  }));
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;

  async function request(method, path, { auth, headers, body } = {}) {
    const response = await fetch(base + path, {
      method, signal: AbortSignal.timeout(5000),
      headers: {
        ...(auth && { Authorization: `Bearer ${auth.token}` }),
        ...(body && { 'Content-Type': 'application/json' }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, headers: response.headers, text, data: text ? JSON.parse(text) : null };
  }

  function duplicatePatch(store, auth, etag) {
    const body = JSON.stringify({ verificationStatus: 'VERIFIED' });
    const url = new URL(base + store.url + '/verification');
    return new Promise((resolve, reject) => {
      const outgoing = httpRequest(url, {
        method: 'PATCH', agent: false, timeout: 5000,
        headers: [
          'Host', url.host,
          'Authorization', `Bearer ${auth.token}`,
          'Content-Type', 'application/json',
          'Content-Length', String(Buffer.byteLength(body)),
          'If-Match', etag,
          'if-match', etag,
        ],
      }, incoming => {
        let data = '';
        incoming.setEncoding('utf8');
        incoming.on('data', chunk => { data += chunk; });
        incoming.once('error', reject);
        incoming.once('end', () => resolve({ status: incoming.statusCode, text: data }));
      });
      outgoing.once('error', reject);
      outgoing.once('timeout', () => outgoing.destroy(new Error('Fixture request timed out')));
      outgoing.end(body);
    }).then(({ status, text }) => ({ status, data: text ? JSON.parse(text) : null }));
  }

  return {
    request, duplicatePatch,
    detail: (store, auth, headers) => request('GET', store.url, { auth, headers }),
    patch: (store, auth, tag, verificationStatus = 'VERIFIED') => request('PATCH', store.url + '/verification', {
      auth, body: { verificationStatus }, headers: tag === undefined ? {} : { 'If-Match': tag },
    }),
  };
}

function state(db, id) {
  return db.prepare('SELECT status_verifikasi, review_revision, verified_by, verified_at, deskripsi FROM vendors WHERE vendor_id=?').get(id);
}

function audit(db) {
  return db.prepare('SELECT actor_id, target_user_id, action, result FROM activity_logs ORDER BY log_id')
    .all().map(row => Object.values(row));
}

function status(result, expected, code) {
  assert.equal(result.status, expected);
  if (code) assert.equal(result.data.code, code);
}

function tagOf(result) {
  status(result, 200);
  const tag = result.headers.get('etag');
  assert.ok(/^"[A-Za-z0-9_-]{43}"$/.test(tag ?? ''));
  return tag;
}

for (const mode of ['fresh', 'migrated']) {
  test(`AV39 gives a stable strong validator and accepts valid transitions on ${mode} v2`, async t => {
    const { db, store, admin } = await fixture(t, mode);
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 3);
    const environment = config();
    const http = await start(t, db, environment);
    const detail = await http.detail(store, admin);
    const tag = tagOf(detail);
    const expected = createHmac('sha256', Buffer.from(environment.AV39_ETAG_KEY, 'base64url'))
      .update(JSON.stringify(['event-supply:admin-vendor-review', environment.AV39_ETAG_EPOCH, 1, store.id, 1]))
      .update('\n').update(detail.text).digest('base64url');
    assert.ok(tag === `"${expected}"`);
    assert.ok(tagOf(await http.detail(store, admin)) === tag);
    assert.match(detail.headers.get('cache-control'), /\bno-store\b/);
    assert.match(detail.headers.get('cache-control'), /\bno-transform\b/);
    assert.equal(detail.headers.get('content-encoding'), null);
    assert.deepEqual(Object.keys(detail.data.data).sort(), [
      'address', 'description', 'id', 'name', 'owner', 'verificationEvidence', 'verificationStatus', 'verifiedAt', 'verifiedBy',
    ]);
    assert.equal(detail.data.data.verificationEvidence, EVIDENCE);
    assert.deepEqual(Object.keys(detail.data.data.owner).sort(), ['accountStatus', 'email', 'id', 'name', 'phone', 'role']);
    assert.ok(!detail.text.includes(expected));

    const approved = await http.patch(store, admin, tag);
    status(approved, 200);
    assert.equal(approved.headers.get('etag'), null);
    assert.equal(approved.headers.get('cache-control'), 'no-store');
    assert.equal(approved.data.data.verifiedBy, admin.userId);
    assert.equal(approved.data.data.verifiedAt, NOW);
    assert.equal(Object.hasOwn(approved.data.data, 'reviewRevision'), false);
    assert.ok(tagOf(await http.detail(store, admin)) !== tag);
    status(await http.patch(store, admin, tag), 409, 'INVALID_VERIFICATION_TRANSITION');

    const suspended = await http.patch(store, admin, tagOf(await http.detail(store, admin)), 'SUSPENDED');
    status(suspended, 200);
    assert.equal(suspended.data.data.verifiedAt, NOW);
    assert.equal(suspended.data.data.verifiedBy, admin.userId);
    status(await http.patch(store, admin, tagOf(await http.detail(store, admin))), 200);
    assert.deepEqual(audit(db), [
      [admin.userId, store.ownerId, 'VENDOR_VERIFICATION_APPROVED', 'SUCCESS'],
      [admin.userId, store.ownerId, 'VENDOR_VERIFICATION_SUSPENDED', 'SUCCESS'],
      [admin.userId, store.ownerId, 'VENDOR_VERIFICATION_REINSTATED', 'SUCCESS'],
    ]);
    assert.equal(state(db, store.id).review_revision, 4);
  });
}

test('AV39 invalidates material vendor and owner changes including ABA and retains the tag on no-op', async t => {
  const { db, store, admin } = await fixture(t);
  const http = await start(t, db, config());
  const original = tagOf(await http.detail(store, admin));
  const setEvidence = db.prepare('UPDATE vendors SET bukti_supplier=? WHERE vendor_id=?');
  setEvidence.run(EVIDENCE, store.id);
  assert.ok(tagOf(await http.detail(store, admin)) === original);
  setEvidence.run('Fixture evidence change', store.id);
  const changed = tagOf(await http.detail(store, admin));
  assert.ok(changed !== original);
  status(await http.patch(store, admin, original), 412, 'PRECONDITION_FAILED');
  setEvidence.run(EVIDENCE, store.id);
  const restored = tagOf(await http.detail(store, admin));
  assert.ok(restored !== original && restored !== changed);
  status(await http.patch(store, admin, original), 412, 'PRECONDITION_FAILED');

  const setName = db.prepare('UPDATE users SET nama=? WHERE user_id=?');
  setName.run('supplier', store.ownerId);
  assert.ok(tagOf(await http.detail(store, admin)) === restored);
  setName.run('Supplier', store.ownerId);
  const ownerEdited = tagOf(await http.detail(store, admin));
  assert.ok(ownerEdited !== restored);
  status(await http.patch(store, admin, restored), 412, 'PRECONDITION_FAILED');
  setName.run('supplier', store.ownerId);
  assert.ok(tagOf(await http.detail(store, admin)) !== restored);
  status(await http.patch(store, admin, restored), 412, 'PRECONDITION_FAILED');
  assert.deepEqual(audit(db), []);
});

test('AV39 enforces exactly one strong If-Match before an eligible write', async t => {
  const { db, store, admin } = await fixture(t);
  const http = await start(t, db, config());
  const tag = tagOf(await http.detail(store, admin));
  status(await http.patch(store, admin), 428, 'PRECONDITION_REQUIRED');
  for (const supplied of ['bare', '*', '', `${tag}, "another"`, 'w/"lowercase"']) {
    const response = await http.patch(store, admin, supplied);
    status(response, 400, 'VALIDATION_ERROR');
    assert.equal(response.data.errors[0].field, 'If-Match');
  }
  status(await http.duplicatePatch(store, admin, tag), 400, 'VALIDATION_ERROR');
  for (const supplied of [`W/${tag}`, '"another"', '"comma,inside"']) {
    status(await http.patch(store, admin, supplied), 412, 'PRECONDITION_FAILED');
  }
  assert.equal(state(db, store.id).review_revision, 1);
  assert.deepEqual(audit(db), []);
  status(await http.patch(store, admin, tag, 'REJECTED'), 200);
  assert.equal(state(db, store.id).verified_by, null);
  assert.equal(state(db, store.id).verified_at, null);
  assert.deepEqual(audit(db), [[admin.userId, store.ownerId, 'VENDOR_VERIFICATION_REJECTED', 'SUCCESS']]);
});

test('AV39 checks current authentication, role, vendor and business eligibility before preconditions', async t => {
  const { db, store, admin } = await fixture(t);
  const student = actor(db, 'review-student', 'STUDENT');
  const revoked = actor(db, 'review-revoked', 'ADMIN');
  const other = vendor(db, 'missing-evidence', null);
  const http = await start(t, db, config(), {
    afterAuthenticate(req) {
      if (req.auth.sessionId === revoked.sessionId) {
        createSessionsRepository(db).revokeSession(revoked.sessionId, NOW);
      }
    },
  });
  const missing = { url: '/api/admin/vendors/999' };
  status(await http.patch(missing, undefined, '*'), 401, 'UNAUTHORIZED');
  status(await http.patch(missing, student, '*'), 403, 'FORBIDDEN');
  status(await http.patch(missing, admin, '*'), 404, 'VENDOR_NOT_FOUND');
  status(await http.patch(store, revoked), 401, 'UNAUTHORIZED');
  status(await http.patch(store, admin, '*', 'SUSPENDED'), 409, 'INVALID_VERIFICATION_TRANSITION');
  status(await http.patch(other, admin, '*'), 409, 'VERIFICATION_EVIDENCE_REQUIRED');
  db.prepare("UPDATE users SET status_akun='SUSPENDED' WHERE user_id=?").run(store.ownerId);
  status(await http.patch(store, admin), 409, 'VENDOR_OWNER_NOT_ELIGIBLE');
  status(await http.request('PATCH', store.url + '/verification', {
    auth: admin, body: { verificationStatus: 'VERIFIED', expectedVersion: 1 },
  }), 400, 'VALIDATION_ERROR');
  status(await http.detail(store, student), 403, 'FORBIDDEN');
  assert.deepEqual(audit(db), []);
});

test('AV39 binds active tags to vendor and epoch across runtimes', async t => {
  const { db, store, admin } = await fixture(t);
  const other = vendor(db, 'other-store');
  const environment = config();
  const first = await start(t, db, environment);
  const sameEpoch = await start(t, db, environment);
  const otherEpoch = await start(t, db, { ...environment, AV39_ETAG_EPOCH: 'fixture-epoch-two' });
  const original = tagOf(await first.detail(store, admin));
  assert.ok(tagOf(await sameEpoch.detail(store, admin)) === original);
  assert.ok(tagOf(await otherEpoch.detail(store, admin)) !== original);
  status(await first.patch(other, admin, original), 412, 'PRECONDITION_FAILED');
  status(await otherEpoch.patch(store, admin, original), 412, 'PRECONDITION_FAILED');
  assert.deepEqual(audit(db), []);
});

test('AV39 serializes two HTTP writers using the same reviewed representation', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'event-supply-av39-http-'));
  const path = join(directory, 'fixture.sqlite');
  const first = new DatabaseSync(path);
  let second;
  t.after(() => {
    second?.close();
    first.close();
    rmSync(path, { force: true });
    rmdirSync(directory);
  });
  first.exec('PRAGMA journal_mode=WAL');
  await migrateDatabase(first);
  const store = vendor(first);
  const admin = actor(first, 'review-admin', 'ADMIN');
  second = new DatabaseSync(path);
  second.exec('PRAGMA busy_timeout=0');
  const environment = config();
  let competingWriteBlocked = false;
  let probeWriteLock = false;
  const a = await start(t, first, environment, {
    clock() {
      if (probeWriteLock) {
        assert.equal(isImmediateTransactionActive(first), true);
        assert.throws(() => second.exec('BEGIN IMMEDIATE'), error => (error.errcode & 255) === 5);
        competingWriteBlocked = true;
      }
      return now();
    },
  });
  const b = await start(t, second, environment);
  const tag = tagOf(await a.detail(store, admin));
  assert.ok(tagOf(await b.detail(store, admin)) === tag);
  probeWriteLock = true;
  const results = await Promise.all([a.patch(store, admin, tag), b.patch(store, admin, tag)]);
  assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
  assert.equal(competingWriteBlocked, true);
  assert.equal(state(first, store.id).review_revision, 2);
  assert.deepEqual(audit(first), [[admin.userId, store.ownerId, 'VENDOR_VERIFICATION_APPROVED', 'SUCCESS']]);
});

test('AV39 rolls back status, revision and audit on failed audit or inconsistent reread', async t => {
  const { db, store, admin } = await fixture(t);
  const http = await start(t, db, config());
  const tag = tagOf(await http.detail(store, admin));
  const before = state(db, store.id);
  for (const sql of [
    "CREATE TEMP TRIGGER fixture_audit BEFORE INSERT ON activity_logs BEGIN SELECT RAISE(ABORT, 'fixture'); END",
    'CREATE TEMP TRIGGER fixture_audit BEFORE INSERT ON activity_logs BEGIN SELECT RAISE(IGNORE); END',
    "CREATE TEMP TRIGGER fixture_audit AFTER INSERT ON activity_logs BEGIN UPDATE vendors SET deskripsi='Fixture drift'; END",
  ]) {
    db.exec(sql);
    const response = await http.patch(store, admin, tag);
    status(response, 500, 'INTERNAL_SERVER_ERROR');
    assert.ok(!response.text.includes(EVIDENCE));
    assert.deepEqual(state(db, store.id), before);
    assert.deepEqual(audit(db), []);
    assert.ok(tagOf(await http.detail(store, admin)) === tag);
    db.exec('DROP TRIGGER fixture_audit');
  }
  status(await http.patch(store, admin, tag), 200);
});

test('AV39 fails closed when a matching review is at the persisted revision limit', async t => {
  const { db, store, admin } = await fixture(t);
  // Set the isolated fixture boundary using the same guard restoration as the database revision tests.
  const guard = 'trg_vendors_review_update_guard';
  const { sql } = db.prepare('SELECT sql FROM sqlite_schema WHERE name=?').get(guard);
  db.exec(`DROP TRIGGER ${guard}`);
  db.prepare('UPDATE vendors SET review_revision=? WHERE vendor_id=?').run(Number.MAX_SAFE_INTEGER, store.id);
  db.exec(sql);
  const http = await start(t, db, config());
  const tag = tagOf(await http.detail(store, admin));
  const before = state(db, store.id);
  status(await http.patch(store, admin, tag), 500, 'INTERNAL_SERVER_ERROR');
  assert.deepEqual(state(db, store.id), before);
  assert.deepEqual(audit(db), []);
  assert.ok(tagOf(await http.detail(store, admin)) === tag);
});

test('AV39 requires approval and canonical server configuration', async t => {
  const { db, store, admin } = await fixture(t);
  const valid = config();
  for (const [environment, options] of [
    [valid, { approved: false }],
    [{ ...valid, AV39_ETAG_KEY: undefined }, {}],
    [{ ...valid, AV39_ETAG_KEY: randomBytes(31).toString('base64url') }, {}],
    [{ ...valid, AV39_ETAG_KEY: valid.AV39_ETAG_KEY + '=' }, {}],
    [{ ...valid, AV39_ETAG_EPOCH: '' }, {}],
    [{ ...valid, AV39_ETAG_EPOCH: 'invalid\nepoch' }, {}],
  ]) {
    const http = await start(t, db, environment, options);
    const detail = await http.detail(store, admin);
    status(detail, 200);
    assert.equal(detail.headers.get('etag'), null);
    status(await http.patch(store, admin), 404, 'ROUTE_NOT_FOUND');
  }
  assert.deepEqual(audit(db), []);
});

test('AV39 stays unmounted without approved schema version, revision column, or intact triggers', async t => {
  const older = await fixture(t, 'v1');
  const latest = await fixture(t);
  const environment = config();
  const verifyDisabled = async (db, store, admin) => {
    const http = await start(t, db, environment);
    const detail = await http.detail(store, admin);
    status(detail, 200);
    assert.equal(detail.headers.get('etag'), null);
    status(await http.patch(store, admin), 404, 'ROUTE_NOT_FOUND');
  };
  await verifyDisabled(older.db, older.store, older.admin);
  older.db.exec('PRAGMA user_version=2');
  await verifyDisabled(older.db, older.store, older.admin);
  latest.db.exec('PRAGMA user_version=4');
  await verifyDisabled(latest.db, latest.store, latest.admin);
  latest.db.exec('PRAGMA user_version=3');
  const active = await start(t, latest.db, environment);
  const tag = tagOf(await active.detail(latest.store, latest.admin));
  latest.db.exec('DROP TRIGGER trg_users_vendor_review_revision');
  await verifyDisabled(latest.db, latest.store, latest.admin);
  status(await active.patch(latest.store, latest.admin, tag), 503, 'INTERNAL_SERVER_ERROR');
  assert.equal(state(latest.db, latest.store.id).review_revision, 1);
  latest.db.exec('CREATE TRIGGER trg_users_vendor_review_revision AFTER UPDATE ON users BEGIN SELECT 1; END');
  await verifyDisabled(latest.db, latest.store, latest.admin);
});

test('AV39 allows conditional CORS requests and confines private evidence to authorized detail', async t => {
  const { db, store, admin } = await fixture(t);
  const http = await start(t, db, config());
  const preflight = await http.request('OPTIONS', store.url + '/verification', { headers: {
    Origin: origin, 'Access-Control-Request-Method': 'PATCH',
    'Access-Control-Request-Headers': 'Authorization, Content-Type, If-Match',
  } });
  status(preflight, 204);
  assert.equal(preflight.headers.get('cache-control'), 'no-store');
  assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
  assert.deepEqual(preflight.headers.get('access-control-allow-headers').toLowerCase().split(/,\s*/), [
    'authorization', 'content-type', 'if-match',
  ]);
  const detail = await http.detail(store, admin, { Origin: origin });
  const tag = tagOf(detail);
  assert.deepEqual(detail.headers.get('access-control-expose-headers').toLowerCase().split(/,\s*/), ['retry-after', 'etag']);
  const list = await http.request('GET', '/api/admin/vendors', { auth: admin });
  status(list, 200);
  assert.ok(!Object.hasOwn(list.data.data.items[0], 'verificationEvidence'));
  const denied = await http.detail(store);
  status(denied, 401, 'UNAUTHORIZED');
  assert.equal(denied.headers.get('cache-control'), 'no-store');
  assert.ok(!denied.text.includes(EVIDENCE) && !denied.text.includes(tag));
  status(await http.request('GET', `/api/vendors/${store.id}`), 404, 'ROUTE_NOT_FOUND');
});
