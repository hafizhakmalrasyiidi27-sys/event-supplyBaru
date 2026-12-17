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
import { createAdminProductRouter } from '../routes/admin-product.routes.mjs';
import { createAdminProductService } from '../services/admin-product.service.mjs';
import { buy, complete, expectError, id, installCandidateFixture, setup } from './vendor-product-fixture.mjs';

const lock = { locked: true };
const unlock = { locked: false };
const publish = { isPublished: true };
const rfq = { ...buy, mechanism: 'RFQ', stock: 8 };
const candidate = (t, options) => setup(t, { initializeManagementSchema: installCandidateFixture, ...options });
const manager = ({ db, now }, options) =>
  createAdminProductService({ db, now, persistenceApproved: true, moderationApproved: true, ...options });

test('native v1 and unapproved moderation fail closed, with CP04 authorization first', t => {
  const v1 = setup(t);
  const admin = v1.actor('admin-v1', null, 'ADMIN').auth;
  expectError(() => manager(v1).listProducts(admin), 503, 'INTERNAL_SERVER_ERROR');
  const fixture = candidate(t);
  const vendor = fixture.actor('vendor');
  const active = fixture.actor('admin', null, 'ADMIN').auth;
  const suspended = fixture.actor('suspended', null, 'ADMIN').auth;
  const revoked = fixture.actor('revoked', null, 'ADMIN').auth;
  const reset = fixture.actor('reset', null, 'ADMIN', 'RESET').auth;
  fixture.db.prepare("UPDATE users SET status_akun='SUSPENDED' WHERE user_id=?").run(suspended.userId);
  fixture.db.prepare("UPDATE sessions SET revoked_at='2026-12-16T11:00:00Z' WHERE session_id=?").run(revoked.sessionId);
  const product = id(fixture.service.createProductDraft(vendor.auth, rfq).id);
  const service = manager(fixture);
  expectError(() => service.listProducts(vendor.auth), 403, 'FORBIDDEN');
  for (const auth of [null, suspended, revoked, reset]) {
    expectError(() => service.getProductDetail(auth, product), 401, 'UNAUTHORIZED');
    expectError(() => service.updateProductModeration(auth, product, lock), 401, 'UNAUTHORIZED');
  }
  const inactive = manager(fixture, { moderationApproved: false });
  assert.equal(inactive.getProductDetail(active, product).moderationStatus, 'UNLOCKED');
  expectError(() => inactive.updateProductModeration(active, product, lock), 503, 'INTERNAL_SERVER_ERROR');
  assert.equal(fixture.count('activity_logs'), 1);
});

test('platform list uses literal filters, deterministic pagination and explicit safe projections', t => {
  const fixture = candidate(t);
  const { db, service, actor } = fixture;
  const auth = actor('admin-filter', null, 'ADMIN').auth;
  const vendor = actor('verified');
  const other = actor('pending', 'PENDING');
  const a = service.createProductDraft(vendor.auth, { ...rfq, name: 'Kit%_\\one' });
  const b = service.createProductDraft(other.auth, { ...rfq, description: 'kit%_\\two' });
  service.createProductDraft(vendor.auth, { ...rfq, name: 'kit-other' });
  db.prepare("UPDATE users SET status_akun='SUSPENDED' WHERE user_id=?").run(other.auth.userId);
  const admin = manager(fixture);
  admin.updateProductModeration(auth, id(b.id), lock);
  admin.updateProductModeration(auth, id(b.id), unlock);
  const query = { search: 'KIT%_\\', categoryId: '1', transactionType: 'PURCHASE',
    mechanism: 'RFQ', isPublished: 'false', moderationStatus: 'UNLOCKED', limit: '1' };
  const first = admin.listProducts(auth, query);
  assert.deepEqual(first.items.map(row => row.id), [b.id]);
  assert.equal(first.items[0].vendor.accountStatus, 'SUSPENDED');
  assert.equal(first.items[0].vendor.verificationStatus, 'PENDING');
  assert.equal(Object.hasOwn(first.items[0], 'ownerUserId'), false);
  assert.deepEqual(admin.listProducts(auth, { ...query, page: '2' }).items.map(row => row.id), [a.id]);
  assert.deepEqual(admin.listProducts(auth, { ...query, page: '3' }), {
    items: [], pagination: { page: 3, limit: 1, totalItems: 2, totalPages: 2 },
  });
  assert.equal(admin.listProducts(auth, { ...query, verificationStatus: 'REJECTED' }).pagination.totalPages, 0);
  assert.deepEqual(admin.listProducts(auth, { ...query, vendorId: String(other.vendorId),
    accountStatus: 'SUSPENDED', verificationStatus: 'PENDING' }).items.map(row => row.id), [b.id]);
  assert.equal(admin.getProductDetail(auth, id(b.id)).description, 'kit%_\\two');
  for (const invalid of [{ accountStatus: [] }, { vendorId: '01' }, { verificationStatus: 'UNKNOWN' }, { password_hash: 'x' }]) {
    expectError(() => admin.listProducts(auth, invalid), 400, 'VALIDATION_ERROR');
  }
  expectError(() => admin.getProductDetail(auth, id(999)), 404, 'PRODUCT_NOT_FOUND');
  expectError(() => admin.getProductDetail(auth, id('1e0')), 400, 'VALIDATION_ERROR', 'id');
  expectError(() => admin.getProductDetail(auth, id(a.id), { unused: 'yes' }), 400, 'VALIDATION_ERROR', 'query');
  expectError(() => admin.updateProductModeration(auth, id(999), lock), 404, 'PRODUCT_NOT_FOUND');
  for (const body of [null, [], {}, { locked: 'false' }, { locked: 1 }, { locked: true, actorId: 1 }]) {
    expectError(() => admin.updateProductModeration(auth, id(a.id), body), 400, 'VALIDATION_ERROR');
  }
});

test('lock writes targeted audit, survives vendor bypass attempts and unlock is unpublished', t => {
  const fixture = candidate(t);
  const { db, service, actor, tick } = fixture;
  const auth = actor('admin-lifecycle', null, 'ADMIN').auth;
  const vendor = actor('vendor-lifecycle');
  const admin = manager(fixture);
  const product = id(service.createProductDraft(vendor.auth, buy).id);
  service.replaceOwnPriceTiers(vendor.auth, product, complete);
  const live = service.updateOwnPublication(vendor.auth, product, publish);
  assert.deepEqual(admin.updateProductModeration(auth, product, unlock), live);
  tick();
  const hidden = admin.updateProductModeration(auth, product, lock);
  assert.equal(hidden.isPublished, false);
  assert.equal(hidden.isPubliclyVisible, false);
  tick();
  assert.deepEqual(admin.updateProductModeration(auth, product, lock), hidden);
  assert.equal(service.updateOwnProduct(vendor.auth, product, { name: 'Edited' }).moderationStatus, 'LOCKED');
  assert.equal(service.replaceOwnPriceTiers(vendor.auth, product, { priceTiers: [] }).moderationStatus, 'LOCKED');
  db.prepare("UPDATE users SET status_akun='SUSPENDED' WHERE user_id=?").run(vendor.auth.userId);
  db.prepare("UPDATE vendors SET status_verifikasi='PENDING' WHERE vendor_id=?").run(vendor.vendorId);
  db.prepare("UPDATE users SET status_akun='ACTIVE' WHERE user_id=?").run(vendor.auth.userId);
  db.prepare("UPDATE vendors SET status_verifikasi='VERIFIED' WHERE vendor_id=?").run(vendor.vendorId);
  expectError(() => service.updateOwnPublication(vendor.auth, product, publish), 409, 'PRODUCT_MODERATION_LOCKED');
  const cleared = admin.updateProductModeration(auth, product, unlock);
  assert.equal(cleared.moderationStatus, 'UNLOCKED');
  assert.equal(cleared.isPublished, false);
  tick();
  assert.deepEqual(admin.updateProductModeration(auth, product, unlock), cleared);
  const logs = db.prepare("SELECT actor_id,target_user_id,target_product_id,action,result FROM activity_logs WHERE action LIKE 'PRODUCT_MODERATION_%' ORDER BY log_id").all();
  assert.deepEqual(logs.map(row => ({ ...row })), ['LOCKED', 'UNLOCKED'].map(action => ({
    actor_id: auth.userId, target_user_id: vendor.auth.userId, target_product_id: live.id,
    action: `PRODUCT_MODERATION_${action}`, result: 'SUCCESS',
  })));
});

test('legacy NULL and invalid prices remain restrictable, including explicit review clearance', t => {
  const fixture = candidate(t);
  const { db, service, actor, count } = fixture;
  const auth = actor('admin-legacy', null, 'ADMIN').auth;
  const vendor = actor('vendor-legacy');
  const admin = manager(fixture);
  const p = service.createProductDraft(vendor.auth, rfq);
  db.prepare("UPDATE products SET moderation_status='REVIEW_REQUIRED',harga_mulai=9007199254740992 WHERE product_id=?").run(p.id);
  expectError(() => admin.getProductDetail(auth, id(p.id)), 409, 'PRODUCT_DATA_REPAIR_REQUIRED');
  assert.equal(admin.updateProductModeration(auth, id(p.id), lock), null);
  assert.equal(admin.updateProductModeration(auth, id(p.id), lock), null);
  assert.equal(admin.updateProductModeration(auth, id(p.id), unlock), null);
  assert.equal(count('activity_logs'), 3);
  assert.equal(db.prepare('SELECT is_active FROM products WHERE product_id=?').get(p.id).is_active, 0);
  db.exec('DROP TRIGGER trg_products_tipe_wajib');
  const legacy = db.prepare("INSERT INTO products(vendor_id,category_id,nama,satuan,mekanisme,jenis,stok,is_active) VALUES(?,1,'Legacy','unit','RFQ','GOODS',0,1)").run(vendor.vendorId).lastInsertRowid;
  assert.equal(admin.getProductDetail(auth, id(legacy)).isPubliclyVisible, false);
  assert.equal(admin.updateProductModeration(auth, id(legacy), lock).moderationStatus, 'LOCKED');
  expectError(() => admin.updateProductModeration(auth, id(legacy), unlock), 409, 'PRODUCT_TYPE_RECONCILIATION_REQUIRED');
  db.prepare("UPDATE products SET moderation_status='REVIEW_REQUIRED' WHERE product_id=?").run(p.id);
  assert.equal(admin.updateProductModeration(auth, id(p.id), unlock), null);
  assert.equal(db.prepare('SELECT moderation_status FROM products WHERE product_id=?').get(p.id).moderation_status, 'UNLOCKED');
});

test('audit and reread errors roll back moderation, and successful moderation preserves history and inventory', t => {
  const fixture = candidate(t);
  const { db, service, actor, count } = fixture;
  const auth = actor('admin-history', null, 'ADMIN').auth;
  const vendor = actor('vendor-history');
  const buyer = actor('buyer-history', null, 'STUDENT').auth;
  const admin = manager(fixture);
  const p = service.createProductDraft(vendor.auth, rfq);
  service.updateOwnPublication(vendor.auth, id(p.id), publish);
  db.prepare("INSERT INTO procurement_lists(user_id,nama_event) VALUES(?,'Fixture')").run(buyer.userId);
  db.prepare("INSERT INTO orders(list_id,vendor_id,kode_order,status,total_harga) VALUES(1,?,'FIXTURE','CONFIRMED',777)").run(vendor.vendorId);
  db.prepare(`INSERT INTO order_items(order_id,product_id,qty,nama_produk_snapshot,satuan_snapshot,mekanisme_snapshot,
    harga_satuan,subtotal,transaction_type_snapshot,stock_state) VALUES(1,?,1,'Fixture','paket','RFQ',777,777,'PURCHASE','DEDUCTED')`).run(p.id);
  db.exec("INSERT INTO quotations(order_item_id,harga_satuan,berlaku_sampai,status) VALUES(1,777,'2026-12-17T00:00:00Z','ACCEPTED')");
  const history = () => ['orders', 'order_items', 'quotations'].map(table => db.prepare(`SELECT * FROM ${table}`).all());
  const before = history();
  db.exec("CREATE TRIGGER reject_moderation BEFORE INSERT ON activity_logs BEGIN SELECT RAISE(ABORT,'fixture'); END");
  expectError(() => admin.updateProductModeration(auth, id(p.id), lock), 500, 'INTERNAL_SERVER_ERROR');
  db.exec(`DROP TRIGGER reject_moderation;
    CREATE TRIGGER mutate_product AFTER INSERT ON activity_logs BEGIN UPDATE products SET stok=0 WHERE product_id=NEW.target_product_id; END`);
  expectError(() => admin.updateProductModeration(auth, id(p.id), lock), 500, 'INTERNAL_SERVER_ERROR');
  const unchanged = admin.getProductDetail(auth, id(p.id));
  assert.equal(unchanged.isPublished, true);
  assert.equal(unchanged.stock, 8);
  assert.equal(count('activity_logs'), 2);
  db.exec('DROP TRIGGER mutate_product');
  assert.equal(admin.updateProductModeration(auth, id(p.id), lock).stock, 8);
  assert.deepEqual(history(), before);
});

test('actual WAL connections serialize admin lock and vendor publish in both commit orders', t => {
  const dir = mkdtempSync(join(tmpdir(), 'b04-wal-'));
  const path = join(dir, 'fixture.sqlite');
  const fixture = candidate(t, { path });
  const { db, service, actor, now } = fixture;
  assert.equal(db.prepare('PRAGMA journal_mode=WAL').get().journal_mode, 'wal');
  db.exec('PRAGMA busy_timeout=0');
  const other = new DatabaseSync(path);
  t.after(() => { other.close(); rmSync(dir, { recursive: true, force: true }); });
  assert.equal(other.prepare('PRAGMA journal_mode').get().journal_mode, 'wal');
  const auth = actor('admin-wal', null, 'ADMIN').auth;
  const vendor = actor('vendor-wal').auth;
  const admin = manager({ db: other, now });
  const first = service.createProductDraft(vendor, rfq);
  assert.equal(service.updateOwnPublication(vendor, id(first.id), publish).isPubliclyVisible, true);
  assert.equal(admin.updateProductModeration(auth, id(first.id), lock).isPubliclyVisible, false);
  const second = service.createProductDraft(vendor, rfq);
  other.function('try_peer_publish', () => {
    expectError(() => service.updateOwnPublication(vendor, id(second.id), publish), 503, 'INTERNAL_SERVER_ERROR');
    return 1;
  });
  other.exec(`CREATE TEMP TRIGGER check_busy BEFORE UPDATE OF moderation_status ON products BEGIN
    SELECT try_peer_publish(); END`);
  assert.equal(admin.updateProductModeration(auth, id(second.id), lock).isPublished, false);
  expectError(() => service.updateOwnPublication(vendor, id(second.id), publish), 409, 'PRODUCT_MODERATION_LOCKED');
});

test('isolated Express router returns structured validation and no-content for a committed legacy lock', async t => {
  const fixture = candidate(t);
  const { db, service, actor } = fixture;
  const auth = actor('admin-http', null, 'ADMIN').auth;
  const vendor = actor('vendor-http').auth;
  const p = service.createProductDraft(vendor, rfq);
  const app = express();
  app.use(express.json());
  app.use('/api/admin', createAdminProductRouter({
    adminProductService: manager(fixture),
    authenticate(req, res, next) {
      if (req.get('X-Test-Actor') !== 'admin') return rejectAuthentication(res, next);
      req.auth = auth;
      return next();
    },
  }));
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}/api/admin/products`;
  const unauthorized = await fetch(base);
  assert.equal(unauthorized.status, 401);
  assert.equal(unauthorized.headers.get('cache-control'), 'no-store');
  const headers = { 'X-Test-Actor': 'admin' };
  const list = await fetch(base, { headers });
  assert.equal(list.status, 200);
  assert.equal((await list.json()).data.items[0].id, p.id);
  const item = await fetch(`${base}/${p.id}`, { headers });
  assert.equal(item.status, 200);
  assert.equal((await item.json()).data.stock, 8);
  db.prepare('UPDATE products SET harga_mulai=9007199254740992 WHERE product_id=?').run(p.id);
  const change = body => fetch(`${base}/${p.id}/moderation`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-Test-Actor': 'admin' }, body: JSON.stringify(body),
  });
  const bad = await change({ locked: 'true' });
  assert.equal(bad.status, 400);
  assert.deepEqual((await bad.json()).errors, [{ field: 'locked', message: 'Must be a boolean' }]);
  const committed = await change(lock);
  assert.equal(committed.status, 204);
  assert.equal(await committed.text(), '');
  assert.equal(db.prepare('SELECT moderation_status FROM products WHERE product_id=?').get(p.id).moderation_status, 'LOCKED');
});
