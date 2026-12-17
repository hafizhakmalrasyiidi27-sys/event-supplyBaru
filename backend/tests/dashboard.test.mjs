import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import express from 'express';

import { rejectAuthentication } from '../middleware/auth.mjs';
import { errorHandler } from '../middleware/error-handler.mjs';
import { createAdminDashboardRouter, createVendorDashboardRouter } from '../routes/dashboard.routes.mjs';
import { createAdminProductService } from '../services/admin-product.service.mjs';
import { createDashboardService } from '../services/dashboard.service.mjs';
import { validateDashboardQuery } from '../utils/dashboard-validation.mjs';
import { buy, complete, expectError, id, installCandidateFixture, setup } from './vendor-product-fixture.mjs';

const orderCapabilities = { ordersApproved: true, completionHistoryApproved: true };
const productCapabilities = { moderationApproved: true, marketplaceVisibilityApproved: true };
const period = { fromDate: '2026-12-16', toDate: '2026-12-16' };

function dashboard({ db, now }, capabilities) {
  return createDashboardService({ db, now, capabilities });
}

function ordersFixture(db, buyerId) {
  const list = db.prepare("INSERT INTO procurement_lists(user_id,nama_event) VALUES (?,'Fixture')");
  const insert = db.prepare(`INSERT INTO orders (list_id,vendor_id,kode_order,status,total_harga,created_at,completed_at,deleted_at)
    VALUES (?,?,?, ?,?,?, '2026-12-01T00:00:00Z',?)`);
  const event = db.prepare(`INSERT INTO order_status_histories(order_id,changed_by,status_baru,changed_at)
    VALUES (?,?,'COMPLETED',?)`);
  let sequence = 0;
  return {
    add(vendorId, status, total, createdAt, deletedAt = null) {
      return insert.run(list.run(buyerId).lastInsertRowid, vendorId, `FIX-${++sequence}`,
        status, total, createdAt, deletedAt).lastInsertRowid;
    },
    complete(orderId, ...timestamps) {
      for (const timestamp of timestamps) event.run(orderId, buyerId, timestamp);
    },
  };
}

test('strict inclusive WIB dates, invalid calendar days, duplicates and foreign scope keys', () => {
  assert.deepEqual(validateDashboardQuery(period), { errors: [], data: {
    period: { ...period, timeZone: 'Asia/Jakarta' }, start: '2026-12-15T17:00:00.000Z', end: '2026-12-16T17:00:00.000Z',
  } });
  assert.equal(validateDashboardQuery({ fromDate: '2024-02-29', toDate: '2024-02-29' }).errors.length, 0);
  for (const query of [{ ...period, fromDate: '2026-02-29' }, { ...period, fromDate: '2026-12-17' },
    { fromDate: period.fromDate }, { ...period, toDate: [period.toDate] }, { vendorId: '2' },
    { ...period, fromDate: '2026-12-16T00:00:00Z' }]) {
    assert.ok(validateDashboardQuery(query).errors.length);
  }
});

test('v1 account and store dimensions are independent, role and session checks precede metrics', t => {
  const fixture = setup(t);
  const { db, actor } = fixture;
  const admin = actor('dashboard-admin', null, 'ADMIN').auth;
  const vendor = actor('dashboard-vendor', 'PENDING');
  const other = actor('other-dashboard-vendor', 'VERIFIED');
  const student = actor('dashboard-student', null, 'STUDENT').auth;
  db.prepare("UPDATE users SET status_akun='SUSPENDED' WHERE user_id=?").run(other.auth.userId);
  const service = dashboard(fixture, productCapabilities);
  const result = service.getAdminOverview(admin);
  assert.deepEqual(result.accounts, { total: 4, byRole: { ADMIN: 1, VENDOR: 2, STUDENT: 1 }, byAccountStatus: { ACTIVE: 3, SUSPENDED: 1 } });
  assert.deepEqual(result.stores, { total: 2, byVerificationStatus: { PENDING: 1, VERIFIED: 1, REJECTED: 0, SUSPENDED: 0 } });
  assert.deepEqual(result.products, { total: 0, published: 0, byModerationStatus: null, marketplaceVisible: null });
  assert.deepEqual(result.recentActivity, []);
  db.exec(`INSERT INTO activity_logs(action,result,created_at)
    VALUES('USER_ACCOUNT_SUSPENDED','SUCCESS','2026-12-15T10:00:00Z')`);
  assert.deepEqual(service.getAdminOverview(admin, period).recentActivity, [{
    id: 1, action: 'USER_ACCOUNT_SUSPENDED', result: 'SUCCESS', createdAt: '2026-12-15T10:00:00.000Z',
  }]);
  assert.equal(result.orders, null);
  assert.equal(result.completed, null);
  assert.deepEqual(service.getVendorOverview(vendor.auth).store, { id: vendor.vendorId, verificationStatus: 'PENDING', accountStatus: 'ACTIVE' });
  expectError(() => service.getAdminOverview(vendor.auth), 403, 'FORBIDDEN');
  expectError(() => service.getVendorOverview(student), 403, 'FORBIDDEN');
  expectError(() => service.getVendorOverview(other.auth), 401, 'UNAUTHORIZED');
  expectError(() => service.getVendorOverview(actor('missing-store', null).auth), 404, 'VENDOR_PROFILE_NOT_FOUND');
  db.prepare("UPDATE sessions SET revoked_at='2026-12-16T11:00:00Z' WHERE session_id=?").run(admin.sessionId);
  expectError(() => service.getAdminOverview(admin), 401, 'UNAUTHORIZED');
});

test('verified v1 order shapes yield zero aggregates and track missing reporting capability independently', t => {
  const fixture = setup(t);
  const auth = fixture.actor('empty', 'VERIFIED').auth;
  assert.equal(dashboard(fixture).getVendorOverview(auth).recentOrders, null);
  const empty = dashboard(fixture, orderCapabilities).getVendorOverview(auth, period);
  assert.deepEqual(empty.orders, { total: 0, byStatus: { PENDING: 0, WAITING_QUOTE: 0, CONFIRMED: 0, PROCESSING: 0, COMPLETED: 0, REJECTED: 0, CANCELLED: 0 } });
  assert.deepEqual(empty.completed, { count: 0, gmvIdr: 0, aovIdr: null });
  assert.deepEqual(empty.recentOrders, []);
  assert.equal(empty.rfqRequiringAction, null);
  fixture.db.exec('DROP TABLE order_status_histories');
  const withoutHistory = dashboard(fixture, orderCapabilities).getVendorOverview(auth);
  assert.equal(withoutHistory.orders.total, 0);
  assert.equal(withoutHistory.completed, null);
});

test('v1 counts intake in WIB, GMV on first completion, soft-delete exclusions and vendor isolation', t => {
  const fixture = setup(t);
  const { db, actor } = fixture;
  const admin = actor('financial-admin', null, 'ADMIN').auth;
  const buyer = actor('financial-buyer', null, 'STUDENT').auth;
  const one = actor('financial-one');
  const two = actor('financial-two');
  const orders = ordersFixture(db, buyer.userId);
  const start = '2026-12-15T17:00:00Z';
  const end = '2026-12-16T17:00:00Z';
  orders.add(one.vendorId, 'PENDING', null, start);
  orders.add(one.vendorId, 'WAITING_QUOTE', null, '2026-12-16T16:59:59.999Z');
  orders.add(one.vendorId, 'CONFIRMED', 1000, end);
  orders.add(one.vendorId, 'CANCELLED', null, start, end);
  const first = orders.add(one.vendorId, 'COMPLETED', 101, '2026-12-14T00:00:00Z');
  orders.complete(first, end, start, '2026-12-16T00:00:00Z');
  const second = orders.add(one.vendorId, 'COMPLETED', 100, start);
  orders.complete(second, '2026-12-16T16:59:59.999Z');
  orders.complete(orders.add(one.vendorId, 'COMPLETED', 900, start), end);
  orders.complete(orders.add(one.vendorId, 'COMPLETED', 800, start, end), start);
  orders.complete(orders.add(two.vendorId, 'COMPLETED', 50, start), start);
  const service = dashboard(fixture, orderCapabilities);
  const result = service.getVendorOverview(one.auth, period);
  assert.equal(result.orders.total, 4);
  assert.equal(result.orders.byStatus.PENDING, 1);
  assert.equal(result.orders.byStatus.WAITING_QUOTE, 1);
  assert.equal(result.orders.byStatus.COMPLETED, 2);
  assert.deepEqual(result.completed, { count: 2, gmvIdr: 201, aovIdr: 101 });
  assert.equal(result.recentOrders.length, 4);
  assert.equal(result.recentOrders[0].status, 'WAITING_QUOTE');
  assert.equal(result.recentOrders.some(row => row.id === first), false);
  assert.deepEqual(service.getVendorOverview(two.auth, period).completed, { count: 1, gmvIdr: 50, aovIdr: 50 });
  const platform = service.getAdminOverview(admin, period);
  assert.equal(platform.orders.total, 5);
  assert.deepEqual(platform.completed, { count: 3, gmvIdr: 251, aovIdr: 84 });
  expectError(() => service.getVendorOverview(one.auth, { vendorId: String(two.vendorId) }), 400, 'VALIDATION_ERROR', 'query');
});

test('v1 financials are unavailable for missing or malformed history and unfinished completed amounts', t => {
  const fixture = setup(t);
  const { db, actor } = fixture;
  const vendor = actor('financial-invalid');
  const buyer = actor('invalid-buyer', null, 'STUDENT').auth;
  const orders = ordersFixture(db, buyer.userId);
  const service = dashboard(fixture, orderCapabilities);
  const order = orders.add(vendor.vendorId, 'COMPLETED', null, '2026-12-16T01:00:00Z');
  assert.equal(service.getVendorOverview(vendor.auth, period).completed, null);
  orders.complete(order, '2026-12-16T02:00:00Z');
  assert.equal(service.getVendorOverview(vendor.auth, period).completed, null);
  db.prepare('UPDATE orders SET total_harga=0 WHERE order_id=?').run(order);
  assert.deepEqual(service.getVendorOverview(vendor.auth, period).completed, { count: 1, gmvIdr: 0, aovIdr: 0 });
  orders.complete(order, '2026-02-30T02:00:00Z');
  assert.equal(service.getVendorOverview(vendor.auth, period).completed, null);
});

test('v1 exact aggregation rejects both unsafe JSON totals and SQLite signed integer overflow', t => {
  const fixture = setup(t);
  const { db, actor } = fixture;
  const vendor = actor('financial-overflow');
  const buyer = actor('overflow-buyer', null, 'STUDENT').auth;
  const orders = ordersFixture(db, buyer.userId);
  const service = dashboard(fixture, orderCapabilities);
  const time = '2026-12-16T10:00:00Z';
  for (let index = 0; index < 2; index++) orders.complete(orders.add(vendor.vendorId, 'COMPLETED', Number.MAX_SAFE_INTEGER, time), time);
  expectError(() => service.getVendorOverview(vendor.auth), 500, 'INTERNAL_SERVER_ERROR');
  for (let index = 0; index < 1023; index++) orders.complete(orders.add(vendor.vendorId, 'COMPLETED', Number.MAX_SAFE_INTEGER, time), time);
  expectError(() => service.getVendorOverview(vendor.auth), 500, 'INTERNAL_SERVER_ERROR');
});

test('candidate products separate publication, moderation and eligible pricing without tier multiplication', t => {
  const fixture = setup(t, { initializeManagementSchema: installCandidateFixture });
  const { db, actor, service } = fixture;
  const admin = actor('visibility-admin', null, 'ADMIN').auth;
  const one = actor('visibility-one', 'VERIFIED');
  const two = actor('visibility-two', 'PENDING');
  const moderation = createAdminProductService({ db, now: fixture.now, persistenceApproved: true, moderationApproved: true });
  const publish = { isPublished: true };
  const tiered = service.createProductDraft(one.auth, buy);
  service.replaceOwnPriceTiers(one.auth, id(tiered.id), complete);
  service.updateOwnPublication(one.auth, id(tiered.id), publish);
  const rfq = service.createProductDraft(one.auth, { ...buy, mechanism: 'RFQ' });
  service.updateOwnPublication(one.auth, id(rfq.id), publish);
  moderation.updateProductModeration(admin, id(rfq.id), { locked: true });
  const reviewed = service.createProductDraft(one.auth, buy);
  db.prepare("UPDATE products SET moderation_status='REVIEW_REQUIRED' WHERE product_id=?").run(reviewed.id);
  const corrupt = service.createProductDraft(one.auth, buy);
  db.prepare('UPDATE products SET is_active=1 WHERE product_id=?').run(corrupt.id);
  const waiting = service.createProductDraft(two.auth, { ...buy, mechanism: 'RFQ' });
  db.prepare('UPDATE products SET is_active=1 WHERE product_id=?').run(waiting.id);
  const modern = dashboard(fixture, productCapabilities);
  assert.deepEqual(modern.getAdminOverview(admin).products, {
    total: 5, published: 3, byModerationStatus: { UNLOCKED: 3, LOCKED: 1, REVIEW_REQUIRED: 1 }, marketplaceVisible: 1,
  });
  assert.equal(modern.getVendorOverview(two.auth).products.marketplaceVisible, 0);
  const own = modern.getVendorOverview(one.auth).products;
  assert.equal(own.total, 4);
  assert.equal(own.marketplaceVisible, service.listOwnProducts(one.auth).items.filter(item => item.isPubliclyVisible).length);
  assert.equal(dashboard(fixture, { moderationApproved: true }).getAdminOverview(admin).products.marketplaceVisible, null);
  db.prepare("UPDATE users SET status_akun='SUSPENDED' WHERE user_id=?").run(one.auth.userId);
  assert.equal(modern.getAdminOverview(admin).products.marketplaceVisible, 0);
});

test('real WAL writer cannot change the response between its first and last aggregate', t => {
  const dir = mkdtempSync(join(tmpdir(), 'b05-wal-'));
  const path = join(dir, 'fixture.sqlite');
  const fixture = setup(t, { path });
  const { db, actor } = fixture;
  const auth = actor('snapshot-admin', null, 'ADMIN').auth;
  const vendor = actor('snapshot-vendor', 'PENDING');
  assert.equal(db.prepare('PRAGMA journal_mode=WAL').get().journal_mode, 'wal');
  const peer = new DatabaseSync(path);
  t.after(() => { peer.close(); rmSync(dir, { recursive: true, force: true }); });
  peer.exec('PRAGMA busy_timeout=0');
  assert.equal(peer.prepare('PRAGMA journal_mode').get().journal_mode, 'wal');
  const update = peer.prepare("UPDATE vendors SET status_verifikasi='VERIFIED' WHERE vendor_id=?");
  const original = db.prepare;
  let attempted = false;
  db.prepare = function prepare(sql) {
    const statement = original.call(this, sql);
    if (sql.includes('FROM users GROUP BY')) {
      const originalAll = statement.all;
      statement.all = function all(...args) {
        const rows = originalAll.apply(this, args);
        if (!attempted) {
          assert.throws(() => update.run(vendor.vendorId), error => (error.errcode & 255) === 5);
          attempted = true;
        }
        return rows;
      };
    }
    return statement;
  };
  const service = dashboard(fixture);
  assert.equal(service.getAdminOverview(auth).stores.byVerificationStatus.PENDING, 1);
  assert.equal(attempted, true);
  update.run(vendor.vendorId);
  assert.equal(service.getAdminOverview(auth).stores.byVerificationStatus.VERIFIED, 1);
});

test('isolated dashboard routers return exact envelopes, role denial and structured date errors', async t => {
  const fixture = setup(t);
  const admin = fixture.actor('http-admin', null, 'ADMIN').auth;
  const vendor = fixture.actor('http-vendor', 'VERIFIED').auth;
  const dashboardService = dashboard(fixture);
  const authenticate = (req, res, next) => {
    const actor = req.get('X-Test-Actor');
    if (actor !== 'admin' && actor !== 'vendor') return rejectAuthentication(res, next);
    req.auth = actor === 'admin' ? admin : vendor;
    return next();
  };
  const app = express();
  app.use('/api/admin', createAdminDashboardRouter({ dashboardService, authenticate }));
  app.use('/api/vendor', createVendorDashboardRouter({ dashboardService, authenticate }));
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/api`;
  const get = (role, actor, search = '') => fetch(`${url}/${role}/dashboard/overview${search}`, {
    headers: actor ? { 'X-Test-Actor': actor } : {},
  });
  const result = await get('admin', 'admin');
  assert.equal(result.status, 200);
  assert.equal(result.headers.get('cache-control'), 'no-store');
  assert.equal((await result.json()).data.accounts.total, 2);
  assert.equal((await (await get('vendor', 'vendor')).json()).data.store.verificationStatus, 'VERIFIED');
  assert.equal((await get('admin', 'vendor')).status, 403);
  assert.equal((await get('vendor')).status, 401);
  const bad = await get('vendor', 'vendor', '?fromDate=2026-02-30');
  assert.equal(bad.status, 400);
  assert.deepEqual((await bad.json()).errors.map(error => error.field), ['fromDate', 'toDate']);
});
