import assert from 'node:assert/strict';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

import { createApp } from '../app.mjs';
import { migrateV2Fixture } from '../repositories/katalog-fixture.mjs';
import { createAuthRouter } from '../routes/auth.routes.mjs';
import { createAuthRuntime } from '../runtime/auth-runtime.mjs';
import { createManagementRuntime } from '../runtime/management-runtime.mjs';
import { generateToken, hashToken } from '../utils/token.mjs';
import { buy, complete, installCandidateFixture } from './vendor-product-fixture.mjs';

const profile = {
  name: 'Fixture Supplier', address: 'Fixture Street', description: 'Fixture description',
  verificationEvidence: 'Fixture supplier document',
};
const routeApprovals = { productPersistence: true, marketplaceVisibility: true, productPublication: true, productModeration: true };

async function fixture(t, { candidate = false, approvals } = {}) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  await migrateV2Fixture(db);
  if (candidate) installCandidateFixture(db);
  db.exec("INSERT INTO categories(nama) VALUES ('Fixture category')");
  const authRuntime = await createAuthRuntime({ db });
  const management = createManagementRuntime({ db, authenticate: authRuntime.authenticate, approvals });
  const app = createApp({ db, authRouter: createAuthRouter(authRuntime), ...management });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  await once(server, 'listening');

  function actor(label, role, purpose = 'LOGIN') {
    const { lastInsertRowid: userId } = db.prepare(
      "INSERT INTO users(nama,email,password_hash,role) VALUES (?,?,'fixture-unused-hash',?)",
    ).run(label, `${label}@example.invalid`, role);
    const token = generateToken();
    const { lastInsertRowid: sessionId } = db.prepare(
      'INSERT INTO sessions(user_id,token_hash,purpose,expires_at) VALUES (?,?,?,?)',
    ).run(userId, hashToken(token), purpose, new Date(Date.now() + 3_600_000).toISOString());
    return { userId, token, sessionId };
  }

  async function request(method, path, { actor, body, raw, headers } = {}) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method,
      headers: { ...(actor && { Authorization: `Bearer ${actor.token}` }),
        ...((raw !== undefined || body !== undefined) && { 'Content-Type': 'application/json' }), ...headers },
      body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
    });
    const content = await response.text();
    return { status: response.status, headers: response.headers, data: content ? JSON.parse(content) : null };
  }

  return { db, actor, request };
}

function error(result, status, code) {
  assert.equal(result.status, status);
  assert.equal(result.data.code, code);
  assert.equal(result.data.success, false);
  assert.equal(result.headers.get('cache-control'), 'no-store');
  assert.equal(Object.hasOwn(result.data, 'stack'), false);
}

test('schema v2 composes auth, vendor profile, admin users and vendors, and both overview routes', async t => {
  const { db, actor, request } = await fixture(t);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 2);
  const admin = actor('admin-composition', 'ADMIN');
  const vendor = actor('vendor-composition', 'VENDOR');
  const student = actor('student-composition', 'STUDENT');
  const missing = await request('GET', '/api/admin/vendors');
  error(missing, 401, 'UNAUTHORIZED');
  assert.equal(missing.headers.get('www-authenticate'), 'Bearer');
  error(await request('GET', '/api/admin/users', { actor: vendor }), 403, 'FORBIDDEN');
  error(await request('GET', '/api/vendor/profile', { actor: student }), 403, 'FORBIDDEN');
  assert.equal((await request('GET', '/api/auth/me', { actor: vendor })).status, 200);
  assert.equal((await request('GET', '/api/health')).status, 200);
  error(await request('GET', '/api/vendor/profile', { actor: vendor }), 404, 'VENDOR_PROFILE_NOT_FOUND');

  const created = await request('POST', '/api/vendor/profile', { actor: vendor, body: profile });
  assert.equal(created.status, 201);
  assert.equal(created.data.data.verificationStatus, 'PENDING');
  const vendorId = created.data.data.id;
  assert.equal((await request('GET', '/api/vendor/profile', { actor: vendor })).data.data.id, vendorId);
  const edited = await request('PATCH', '/api/vendor/profile', { actor: vendor, body: { description: 'Edited fixture' } });
  assert.equal(edited.status, 200);
  assert.equal(Object.hasOwn(edited.data.data, 'reviewRevision'), false);
  assert.equal(db.prepare('SELECT review_revision FROM vendors WHERE vendor_id=?').get(vendorId).review_revision, 2);
  error(await request('POST', '/api/vendor/profile/resubmit', { actor: vendor, body: {} }), 409, 'INVALID_VERIFICATION_TRANSITION');
  db.prepare("UPDATE vendors SET status_verifikasi='REJECTED' WHERE vendor_id=?").run(vendorId);
  const resubmitted = await request('POST', '/api/vendor/profile/resubmit', { actor: vendor, body: {} });
  assert.equal(resubmitted.status, 200);
  assert.equal(resubmitted.data.data.verificationStatus, 'PENDING');
  const vendors = await request('GET', '/api/admin/vendors?verificationStatus=PENDING', { actor: admin });
  assert.equal(vendors.data.data.pagination.totalItems, 1);
  assert.equal((await request('GET', `/api/admin/vendors/${vendorId}`, { actor: admin })).data.data.id, vendorId);
  assert.equal((await request('GET', '/api/admin/users?role=VENDOR', { actor: admin })).data.data.items[0].id, vendor.userId);
  assert.equal((await request('GET', `/api/admin/users/${vendor.userId}`, { actor: admin })).status, 200);
  error(await request('PATCH', `/api/admin/vendors/${vendorId}/verification`, { actor: admin, body: {} }), 404, 'ROUTE_NOT_FOUND');
  assert.equal((await request('GET', '/api/admin/dashboard/overview', { actor: admin })).data.data.orders, null);
  const overview = await request('GET', '/api/vendor/dashboard/overview', { actor: vendor });
  assert.equal(overview.data.data.store.id, vendorId);
  assert.equal(overview.data.data.completed, null);
  assert.equal(overview.data.data.products.marketplaceVisible, null);
});

test('schema v2 HTTP validation, parser errors, preflight, and protected response headers', async t => {
  const { actor, request } = await fixture(t);
  const vendor = actor('vendor-validation', 'VENDOR');
  const admin = actor('admin-validation', 'ADMIN');
  const origin = 'http://localhost:5173';
  const preflight = await request('OPTIONS', '/api/vendor/profile', { headers: {
    Origin: origin, 'Access-Control-Request-Method': 'PATCH', 'Access-Control-Request-Headers': 'Authorization, Content-Type',
  } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
  assert.match(preflight.headers.get('access-control-allow-headers'), /authorization/i);
  assert.equal(preflight.headers.get('cache-control'), 'no-store');

  const invalid = await request('POST', '/api/vendor/profile', { actor: vendor,
    body: { ...profile, 'fictional-unknown-key': true }, headers: { Origin: origin } });
  error(invalid, 400, 'VALIDATION_ERROR');
  assert.equal(invalid.headers.get('access-control-allow-origin'), origin);
  assert.deepEqual(invalid.data.errors, [{ field: 'body', message: 'Unsupported field' }]);
  const malformed = await request('POST', '/api/vendor/profile', { actor: vendor, raw: '{' });
  error(malformed, 400, 'INVALID_JSON');
  error(await request('POST', '/api/vendor/profile', { actor: vendor, body: { name: 'x'.repeat(110_000) } }), 413, 'PAYLOAD_TOO_LARGE');
  for (const query of ['?page=1&page=2', '?role[]=VENDOR', '?search=%E0%A4']) {
    error(await request('GET', `/api/admin/users${query}`, { actor: admin }), 400, 'VALIDATION_ERROR');
  }
  error(await request('GET', '/api/vendor/profile?vendorId=1', { actor: vendor }), 400, 'VALIDATION_ERROR');
  const malformedId = await request('GET', '/api/admin/vendors/01', { actor: admin });
  error(malformedId, 400, 'VALIDATION_ERROR');
  assert.equal(malformedId.data.errors[0].field, 'id');
});

test('schema v2 suspension revokes sessions and HTTP failure rolls back status and revocations', async t => {
  const { db, actor, request } = await fixture(t);
  const admin = actor('admin-governance', 'ADMIN');
  const vendor = actor('vendor-governance', 'VENDOR');
  const reset = actor('reset-governance', 'VENDOR', 'RESET');
  error(await request('GET', '/api/vendor/dashboard/overview', { actor: reset }), 401, 'UNAUTHORIZED');
  const path = `/api/admin/users/${vendor.userId}/status`;
  const suspend = () => request('PATCH', path, { actor: admin, body: { accountStatus: 'SUSPENDED' } });
  db.exec("CREATE TRIGGER deny_suspension_audit BEFORE INSERT ON activity_logs WHEN NEW.action='USER_ACCOUNT_SUSPENDED' BEGIN SELECT RAISE(ABORT,'fictional internal detail'); END");
  const failed = await suspend();
  error(failed, 500, 'INTERNAL_SERVER_ERROR');
  assert.equal(failed.data.message, 'Internal server error');
  assert.equal(db.prepare('SELECT status_akun FROM users WHERE user_id=?').get(vendor.userId).status_akun, 'ACTIVE');
  assert.equal(db.prepare('SELECT revoked_at FROM sessions WHERE session_id=?').get(vendor.sessionId).revoked_at, null);
  assert.equal((await request('GET', '/api/auth/me', { actor: vendor })).status, 200);
  db.exec('DROP TRIGGER deny_suspension_audit');
  assert.equal((await suspend()).data.data.accountStatus, 'SUSPENDED');
  const denied = await request('GET', '/api/vendor/profile', { actor: vendor });
  error(denied, 401, 'UNAUTHORIZED');
  assert.equal(denied.headers.get('www-authenticate'), 'Bearer');
  assert.equal((await request('PATCH', path, { actor: admin, body: { accountStatus: 'ACTIVE' } })).status, 200);
  error(await request('GET', '/api/vendor/profile', { actor: vendor }), 401, 'UNAUTHORIZED');
  const unrevoked = actor('suspended-with-login', 'VENDOR');
  db.prepare("UPDATE users SET status_akun='SUSPENDED' WHERE user_id=?").run(unrevoked.userId);
  error(await request('GET', '/api/vendor/dashboard/overview', { actor: unrevoked }), 401, 'UNAUTHORIZED');
});

test('management runtime does not mount products merely from approval flags or candidate columns alone', async t => {
  for (const options of [{ approvals: routeApprovals }, { candidate: true }]) {
    const { actor, request } = await fixture(t, options);
    const admin = actor('admin-gate', 'ADMIN');
    const vendor = actor('vendor-gate', 'VENDOR');
    error(await request('GET', '/api/admin/products', { actor: admin }), 404, 'ROUTE_NOT_FOUND');
    error(await request('POST', '/api/vendor/products', { actor: vendor, body: buy }), 404, 'ROUTE_NOT_FOUND');
    assert.equal((await request('GET', '/api/admin/dashboard/overview', { actor: admin })).data.data.products.byModerationStatus, null);
  }
});

test('candidate persistence alone permits reads and drafts, while publication and moderation remain unmounted', async t => {
  const { actor, request } = await fixture(t, { candidate: true, approvals: { productPersistence: true } });
  const admin = actor('admin-drafts', 'ADMIN');
  const vendor = actor('vendor-drafts', 'VENDOR');
  await request('POST', '/api/vendor/profile', { actor: vendor, body: profile });
  const created = await request('POST', '/api/vendor/products', { actor: vendor, body: buy });
  assert.equal(created.status, 201);
  const id = created.data.data.id;
  assert.equal((await request('GET', `/api/admin/products/${id}`, { actor: admin })).status, 200);
  error(await request('PATCH', `/api/admin/products/${id}/moderation`, { actor: admin, body: { locked: true } }), 404, 'ROUTE_NOT_FOUND');
  error(await request('PATCH', `/api/vendor/products/${id}/publication`, { actor: vendor, body: { isPublished: true } }), 404, 'ROUTE_NOT_FOUND');
});

test('candidate routes compose end to end with cross-owner guards, tiers and narrow 204 outcomes', async t => {
  const { db, actor, request } = await fixture(t, { candidate: true, approvals: routeApprovals });
  const admin = actor('admin-candidate', 'ADMIN');
  const vendor = actor('vendor-candidate', 'VENDOR');
  const peer = actor('peer-candidate', 'VENDOR');
  for (const owner of [vendor, peer]) {
    assert.equal((await request('POST', '/api/vendor/profile', { actor: owner, body: profile })).status, 201);
    db.prepare("UPDATE vendors SET status_verifikasi='VERIFIED' WHERE user_id=?").run(owner.userId);
  }
  const created = await request('POST', '/api/vendor/products', { actor: vendor, body: buy });
  assert.equal(created.status, 201);
  const id = created.data.data.id;
  const own = `/api/vendor/products/${id}`;
  for (const [method, path, body] of [['GET', own], ['PATCH', own, { name: 'Cross-owner' }],
    ['PUT', `${own}/price-tiers`, complete], ['PATCH', `${own}/publication`, { isPublished: true }]]) {
    error(await request(method, path, { actor: peer, body }), 404, 'PRODUCT_NOT_FOUND');
  }
  error(await request('GET', '/api/admin/products', { actor: vendor }), 403, 'FORBIDDEN');
  assert.equal((await request('GET', '/api/vendor/products', { actor: peer })).data.data.items.length, 0);
  assert.equal((await request('PATCH', own, { actor: vendor, body: { name: 'Renamed fixture' } })).status, 200);
  assert.equal((await request('PUT', `${own}/price-tiers`, { actor: vendor, body: complete })).data.data.startingPrice, 20000);
  assert.equal((await request('PATCH', `${own}/publication`, { actor: vendor, body: { isPublished: true } })).data.data.isPublished, true);
  assert.equal((await request('GET', '/api/admin/products', { actor: admin })).data.data.items.length, 1);

  db.prepare('UPDATE products SET harga_mulai=9007199254740992 WHERE product_id=?').run(id);
  const unpublish = await request('PATCH', `${own}/publication`, { actor: vendor, body: { isPublished: false } });
  assert.equal(unpublish.status, 204);
  assert.equal(unpublish.data, null);
  const moderated = await request('PATCH', `/api/admin/products/${id}/moderation`, { actor: admin, body: { locked: true } });
  assert.equal(moderated.status, 204);
  assert.equal(moderated.data, null);
  assert.deepEqual({ ...db.prepare('SELECT moderation_status,is_active FROM products WHERE product_id=?').get(id) },
    { moderation_status: 'LOCKED', is_active: 0 });
  assert.equal((await request('GET', '/api/admin/dashboard/overview', { actor: admin })).data.data.completed, null);
  const rental = await request('POST', '/api/vendor/products', { actor: vendor, body: { ...buy, transactionType: 'RENTAL' } });
  const rentalPath = `/api/vendor/products/${rental.data.data.id}`;
  error(await request('PATCH', rentalPath, { actor: vendor, body: { stock: 1, expectedCapacity: 0 } }), 503, 'INTERNAL_SERVER_ERROR');
});
