import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { isImmediateTransactionActive } from '../database/transaction.mjs';
import { createVendorProductService } from '../services/vendor-product.service.mjs';
import { buy, complete, expectError, id, installCandidateFixture, setup } from './vendor-product-fixture.mjs';

const candidate = (t, options) => setup(t, { initializeManagementSchema: installCandidateFixture, ...options });
function walCandidate(t, serviceOptions) {
  const directory = mkdtempSync(join(tmpdir(), 'cp10-'));
  const path = join(directory, 'fixture.sqlite');
  const context = candidate(t, { path, serviceOptions });
  assert.equal(context.db.prepare('PRAGMA journal_mode=WAL').get().journal_mode, 'wal');
  context.db.exec('PRAGMA busy_timeout=0');
  const other = new DatabaseSync(path);
  t.after(() => { other.close(); rmSync(directory, { recursive: true, force: true }); });
  assert.equal(other.prepare('PRAGMA journal_mode').get().journal_mode, 'wal');
  return { ...context, other };
}
const publish = { isPublished: true };
const unpublish = { isPublished: false };
const ask = body => ({ ...buy, mechanism: 'RFQ', ...body });

test('PENDING and REJECTED vendors create typed drafts with atomic initial inventory', t => {
  const { db, service, actor } = candidate(t);
  for (const [label, state, type, stock, expectedStock] of [
    ['buy', 'PENDING', 'PURCHASE', Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
    ['rent', 'REJECTED', 'RENTAL', 14, 14],
    ['service', 'PENDING', 'SERVICE', undefined, null],
    ['default', 'PENDING', 'PURCHASE', undefined, 0],
    ['rental-default', 'PENDING', 'RENTAL', undefined, 0],
  ]) {
    const { auth, vendorId } = actor(label, state);
    const product = service.createProductDraft(auth, {
      ...buy, categoryId: 2, transactionType: type, ...(stock === undefined ? {} : { stock }),
    });
    assert.equal(product.stock, expectedStock);
    assert.equal(product.rentalPriceUnit, type === 'RENTAL' ? 'DAY' : null);
    assert.equal(product.isPublished, false);
    assert.equal(product.isPubliclyVisible, false);
    assert.equal(product.moderationStatus, 'UNLOCKED');
    assert.deepEqual(product.priceTiers, []);
    const stored = db.prepare('SELECT vendor_id, stok, jenis FROM products WHERE product_id = ?').get(product.id);
    assert.deepEqual({ ...stored }, { vendor_id: vendorId, stok: expectedStock, jenis: type === 'SERVICE' ? 'SERVICE' : 'GOODS' });
    const event = db.prepare('SELECT actor_id, target_user_id, action FROM activity_logs WHERE target_product_id = ?').get(product.id);
    assert.deepEqual({ ...event }, { actor_id: auth.userId, target_user_id: auth.userId, action: 'VENDOR_PRODUCT_CREATED' });
    expectError(() => service.updateOwnPublication(auth, id(product.id), publish), 409, 'STORE_NOT_VERIFIED');
  }
});

test('protected DTO returns an allowlisted shape and cross-owner IDs look missing', t => {
  const { service, actor } = candidate(t);
  const { auth } = actor('owner');
  const { auth: other } = actor('other');
  const p = service.createProductDraft(auth, { ...buy, description: 'Fixture description' });
  assert.deepEqual(Object.keys(p).sort(), [
    'category', 'description', 'id', 'isPubliclyVisible', 'isPublished', 'mechanism', 'minOrder', 'moderationStatus',
    'name', 'priceTiers', 'rentalPriceUnit', 'startingPrice', 'stock', 'transactionType', 'unit', 'updatedAt', 'vendor',
  ].sort());
  assert.deepEqual(Object.keys(p.vendor).sort(), ['accountStatus', 'id', 'name', 'verificationStatus']);
  for (const key of [p.id, 999]) {
    expectError(() => service.getOwnProduct(other, id(key)), 404, 'PRODUCT_NOT_FOUND');
    expectError(() => service.updateOwnProduct(other, id(key), { name: 'Fixture edit' }), 404, 'PRODUCT_NOT_FOUND');
    expectError(() => service.replaceOwnPriceTiers(other, id(key), complete), 404, 'PRODUCT_NOT_FOUND');
    expectError(() => service.updateOwnPublication(other, id(key), unpublish), 404, 'PRODUCT_NOT_FOUND');
  }
  assert.equal(service.listOwnProducts(other).pagination.totalItems, 0);
  expectError(() => service.listOwnProducts(actor('no-profile', null).auth), 404, 'VENDOR_PROFILE_NOT_FOUND');
});

test('category validation, query validation, literal matching and empty-page totals are consistent', t => {
  const { service, actor } = candidate(t);
  const { auth } = actor('pages');
  expectError(() => service.createProductDraft(auth, { ...buy, categoryId: 999 }), 400, 'VALIDATION_ERROR', 'categoryId');
  const products = ['KiT%_\\one', 'kit%_\\two', 'kit-other'].map(name => service.createProductDraft(auth, { ...buy, name }));
  const query = { search: 'KIT%_\\', categoryId: '1', transactionType: 'PURCHASE', isPublished: 'false', limit: '1' };
  assert.deepEqual(service.listOwnProducts(auth, query).items.map(p => p.id), [products[1].id]);
  assert.deepEqual(service.listOwnProducts(auth, { ...query, page: '2' }).items.map(p => p.id), [products[0].id]);
  assert.deepEqual(service.listOwnProducts(auth, { ...query, page: '3' }), {
    items: [], pagination: { page: 3, limit: 1, totalItems: 2, totalPages: 2 },
  });
  assert.equal(service.listOwnProducts(auth, { search: 'unknown' }).pagination.totalPages, 0);
  expectError(() => service.getOwnProduct(auth, id(products[0].id), { repeated: [] }), 400, 'VALIDATION_ERROR', 'query');
  expectError(() => service.updateOwnProduct(auth, id(products[0].id), { categoryId: 999 }), 400, 'VALIDATION_ERROR', 'categoryId');
});

test('draft gaps are allowed, published tiers are complete, and stored price powers list, detail and sorting', t => {
  const { db, service, actor } = candidate(t);
  const { auth } = actor('tiers');
  const p = service.createProductDraft(auth, buy);
  const q = service.createProductDraft(auth, ask({ rfqStartingPrice: 22000 }));
  const gap = { priceTiers: [{ minQty: 20, maxQty: null, unitPrice: 10000 }] };
  expectError(() => service.updateOwnPublication(auth, id(p.id), publish), 409, 'PRODUCT_PRICING_INCOMPLETE');
  assert.equal(service.replaceOwnPriceTiers(auth, id(p.id), gap).startingPrice, 10000);
  expectError(() => service.updateOwnPublication(auth, id(p.id), publish), 409, 'PRODUCT_PRICING_INCOMPLETE');
  expectError(() => service.replaceOwnPriceTiers(auth, id(p.id), {
    priceTiers: [{ minQty: 10, maxQty: 50, unitPrice: 1 }, ...complete.priceTiers.slice(1)],
  }), 400, 'VALIDATION_ERROR', 'priceTiers[1].minQty');
  service.replaceOwnPriceTiers(auth, id(p.id), { priceTiers: [...complete.priceTiers].reverse() });
  assert.equal(service.getOwnProduct(auth, id(p.id)).startingPrice, 20000);
  const listed = service.listOwnProducts(auth, { mechanism: 'TIERED' }).items[0];
  assert.equal(listed.startingPrice, 20000);
  assert.equal(Object.hasOwn(listed, 'priceTiers'), false);
  assert.deepEqual(db.prepare('SELECT product_id FROM products ORDER BY harga_mulai').all().map(row => row.product_id), [p.id, q.id]);
  assert.equal(service.updateOwnPublication(auth, id(p.id), publish).isPubliclyVisible, true);
  expectError(() => service.replaceOwnPriceTiers(auth, id(p.id), { priceTiers: [] }), 409, 'PRODUCT_PRICING_INCOMPLETE');
  expectError(() => service.updateOwnProduct(auth, id(p.id), { minOrder: 11 }), 400, 'VALIDATION_ERROR', 'minOrder');
  expectError(() => service.updateOwnProduct(auth, id(p.id), { mechanism: 'RFQ' }), 409, 'PRODUCT_UNPUBLISH_REQUIRED');
  service.updateOwnPublication(auth, id(p.id), unpublish);
  assert.equal(service.replaceOwnPriceTiers(auth, id(p.id), { priceTiers: [] }).startingPrice, null);
});

test('RFQ price is an optional hint and a draft mechanism switch clears prior pricing', t => {
  const { service, actor, db } = candidate(t);
  const { auth } = actor('mechanism');
  const p = service.createProductDraft(auth, { ...buy, description: 'Retained' });
  service.replaceOwnPriceTiers(auth, id(p.id), complete);
  const rfq = service.updateOwnProduct(auth, id(p.id), { mechanism: 'RFQ', rfqStartingPrice: 0 });
  assert.equal(rfq.description, 'Retained');
  assert.equal(rfq.startingPrice, 0);
  assert.deepEqual(rfq.priceTiers, []);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM price_tiers').get().n, 0);
  expectError(() => service.replaceOwnPriceTiers(auth, id(p.id), { priceTiers: [] }), 409, 'PRODUCT_NOT_TIERED');
  assert.equal(service.updateOwnProduct(auth, id(p.id), { rfqStartingPrice: null }).startingPrice, null);
  const tiered = service.updateOwnProduct(auth, id(p.id), { mechanism: 'TIERED', description: '  ' });
  assert.equal(tiered.description, null);
  assert.equal(tiered.startingPrice, null);
});

test('normalized edit, duplicate publication and canonical tier repetition do not write', t => {
  const { db, service, actor, tick, count } = candidate(t);
  const { auth } = actor('no-op');
  const p = service.createProductDraft(auth, buy);
  const priced = service.replaceOwnPriceTiers(auth, id(p.id), complete);
  const ids = db.prepare('SELECT tier_id FROM price_tiers ORDER BY tier_id').all();
  tick();
  assert.deepEqual(service.updateOwnProduct(auth, id(p.id), { name: '  Fixture kit ', description: null }), priced);
  assert.deepEqual(service.replaceOwnPriceTiers(auth, id(p.id), { priceTiers: [...complete.priceTiers].reverse() }), priced);
  assert.deepEqual(db.prepare('SELECT tier_id FROM price_tiers ORDER BY tier_id').all(), ids);
  assert.equal(count('activity_logs'), 2);
  const active = service.updateOwnPublication(auth, id(p.id), publish);
  tick();
  assert.deepEqual(service.updateOwnPublication(auth, id(p.id), publish), active);
  assert.equal(count('activity_logs'), 3);
});

test('SUSPENDED store can read and unpublish but cannot create, edit, set tiers or publish', t => {
  const { db, service, actor } = candidate(t);
  const { auth, vendorId } = actor('suspended-store');
  const p = service.createProductDraft(auth, ask());
  service.updateOwnPublication(auth, id(p.id), publish);
  db.prepare("UPDATE vendors SET status_verifikasi='SUSPENDED' WHERE vendor_id=?").run(vendorId);
  assert.equal(service.getOwnProduct(auth, id(p.id)).isPubliclyVisible, false);
  assert.equal(service.listOwnProducts(auth).pagination.totalItems, 1);
  expectError(() => service.createProductDraft(auth, buy), 409, 'STORE_SUSPENDED');
  expectError(() => service.updateOwnProduct(auth, id(p.id), { name: 'Edit' }), 409, 'STORE_SUSPENDED');
  expectError(() => service.replaceOwnPriceTiers(auth, id(p.id), complete), 409, 'STORE_SUSPENDED');
  expectError(() => service.updateOwnPublication(auth, id(p.id), publish), 409, 'STORE_NOT_VERIFIED');
  assert.equal(service.updateOwnPublication(auth, id(p.id), unpublish).isPublished, false);
});

test('lock survives edits, tier changes, account reactivation and store reverification', t => {
  const { db, service, actor } = candidate(t);
  const { auth, vendorId } = actor('locked');
  const p = service.createProductDraft(auth, buy);
  service.replaceOwnPriceTiers(auth, id(p.id), complete);
  service.updateOwnPublication(auth, id(p.id), publish);
  const lock = db.prepare("UPDATE products SET is_active=0, moderation_status=? WHERE product_id=?");
  for (const state of ['LOCKED', 'REVIEW_REQUIRED']) {
    lock.run(state, p.id);
    assert.throws(() => db.prepare('UPDATE products SET is_active=1 WHERE product_id=?').run(p.id), /CHECK constraint/);
    assert.equal(service.updateOwnProduct(auth, id(p.id), { name: 'Repaired draft' }).moderationStatus, state);
    assert.equal(service.replaceOwnPriceTiers(auth, id(p.id), { priceTiers: [{ minQty: 10, maxQty: null, unitPrice: 1 }] }).moderationStatus, state);
    db.prepare("UPDATE users SET status_akun='SUSPENDED' WHERE user_id=?").run(auth.userId);
    expectError(() => service.listOwnProducts(auth), 401, 'UNAUTHORIZED');
    db.prepare("UPDATE users SET status_akun='ACTIVE' WHERE user_id=?").run(auth.userId);
    db.prepare("UPDATE vendors SET status_verifikasi='PENDING' WHERE vendor_id=?").run(vendorId);
    expectError(() => service.updateOwnPublication(auth, id(p.id), publish), 409, 'PRODUCT_MODERATION_LOCKED');
    db.prepare("UPDATE vendors SET status_verifikasi='VERIFIED' WHERE vendor_id=?").run(vendorId);
    assert.equal(service.updateOwnPublication(auth, id(p.id), unpublish).isPubliclyVisible, false);
    expectError(() => service.updateOwnPublication(auth, id(p.id), publish), 409, 'PRODUCT_MODERATION_LOCKED');
  }
  lock.run('UNLOCKED', p.id);
  assert.equal(service.getOwnProduct(auth, id(p.id)).isPubliclyVisible, false);
  assert.equal(service.updateOwnPublication(auth, id(p.id), publish).isPubliclyVisible, true);
});

test('legacy NULL type stays private, can unpublish and cannot be reconciled through vendor edits', t => {
  const { db, service, actor } = candidate(t);
  const { auth, vendorId } = actor('legacy');
  db.exec('DROP TRIGGER trg_products_tipe_wajib');
  const { lastInsertRowid } = db.prepare(`INSERT INTO products (vendor_id,category_id,nama,satuan,mekanisme,jenis,stok,is_active)
    VALUES (?,1,'Legacy fixture','unit','RFQ','GOODS',0,1)`).run(vendorId);
  const params = id(lastInsertRowid);
  const p = service.getOwnProduct(auth, params);
  assert.equal(p.transactionType, null);
  assert.equal(p.isPubliclyVisible, false);
  assert.equal(service.listOwnProducts(auth, { transactionType: 'PURCHASE' }).pagination.totalItems, 0);
  expectError(() => service.updateOwnProduct(auth, params, { name: 'Edit' }), 409, 'PRODUCT_TYPE_RECONCILIATION_REQUIRED');
  expectError(() => service.replaceOwnPriceTiers(auth, params, complete), 409, 'PRODUCT_TYPE_RECONCILIATION_REQUIRED');
  expectError(() => service.updateOwnPublication(auth, params, publish), 409, 'PRODUCT_TYPE_RECONCILIATION_REQUIRED');
  assert.equal(service.updateOwnPublication(auth, params, unpublish).isPublished, false);
});

test('revoked and RESET sessions, suspended account and wrong role cannot mutate', t => {
  const { db, service, actor, count } = candidate(t);
  const { auth } = actor('revoked');
  db.prepare("UPDATE sessions SET revoked_at='2026-12-16T11:00:00Z' WHERE session_id=?").run(auth.sessionId);
  expectError(() => service.createProductDraft(auth, buy), 401, 'UNAUTHORIZED');
  expectError(() => service.createProductDraft(actor('reset', 'VERIFIED', 'VENDOR', 'RESET').auth, buy), 401, 'UNAUTHORIZED');
  const student = actor('student', null, 'STUDENT');
  expectError(() => service.createProductDraft(student.auth, buy), 403, 'FORBIDDEN');
  const suspended = actor('suspended-account');
  db.prepare("UPDATE users SET status_akun='SUSPENDED' WHERE user_id=?").run(suspended.auth.userId);
  expectError(() => service.createProductDraft(suspended.auth, buy), 401, 'UNAUTHORIZED');
  assert.equal(count('products'), 0);
});

test('explicit publication and inventory boundaries reject unsupported operations without partial writes', t => {
  const { db, service, actor, count, now } = candidate(t, { serviceOptions: { publicationApproved: false } });
  const { auth } = actor('blocked');
  const rental = service.createProductDraft(auth, ask({ transactionType: 'RENTAL', stock: 9 }));
  const purchase = service.createProductDraft(auth, ask({ stock: 3 }));
  expectError(() => service.updateOwnPublication(auth, id(purchase.id), publish), 503, 'INTERNAL_SERVER_ERROR');
  const publicationReady = createVendorProductService({ db, now, persistenceApproved: true, publicationApproved: true });
  expectError(() => publicationReady.updateOwnPublication(auth, id(rental.id), publish), 503, 'INTERNAL_SERVER_ERROR');
  expectError(() => service.updateOwnProduct(auth, id(rental.id), { name: 'Unapplied edit', stock: 8, expectedCapacity: 9 }), 503, 'INTERNAL_SERVER_ERROR');
  expectError(() => service.updateOwnProduct(auth, id(purchase.id), { stock: 5, expectedCapacity: 3 }), 400, 'VALIDATION_ERROR', 'stock');
  assert.deepEqual(service.getOwnProduct(auth, id(rental.id)), rental);
  assert.deepEqual(service.getOwnProduct(auth, id(purchase.id)), purchase);
  assert.equal(count('activity_logs'), 2);
});

test('rental dependency receives transaction-bound current stock; no-op or conflict leaves all fields unchanged', t => {
  let calls = 0;
  const { service, actor, count } = candidate(t, { serviceOptions: {
    rentalInventoryApproved: true,
    now: () => Date.parse('2026-12-16T18:00:00Z'),
    createInventoryRepository(db, { assertWriteTransaction }) {
      assert.throws(assertWriteTransaction);
      return { changeRentalCapacity(args) {
        assertWriteTransaction();
        calls++;
        assert.equal(isImmediateTransactionActive(db), true);
        assert.equal(args.expectedCapacity, 7);
        assert.equal(args.newCapacity, 3);
        assert.equal(args.asOfDate, '2026-12-17');
        return { outcome: 'BELOW_BOOKED_PEAK', changes: 0, peakQuantity: 4n };
      } };
    },
  } });
  const { auth } = actor('inventory-contract-double');
  const p = service.createProductDraft(auth, ask({ transactionType: 'RENTAL', stock: 7 }));
  assert.deepEqual(service.updateOwnProduct(auth, id(p.id), { stock: 7, expectedCapacity: 7 }), p);
  assert.equal(calls, 0);
  expectError(() => service.updateOwnProduct(auth, id(p.id), { stock: 3, expectedCapacity: 7, name: 'Unapplied edit' }), 409, 'RENTAL_CAPACITY_CONFLICT');
  assert.equal(calls, 1);
  assert.deepEqual(service.getOwnProduct(auth, id(p.id)), p);
  assert.equal(count('activity_logs'), 1);
});

test('audit and authoritative-reread failures roll back draft inventory, tier writes and audit', t => {
  const { db, service, actor, count } = candidate(t);
  const { auth } = actor('rollback');
  db.exec("CREATE TRIGGER block_log BEFORE INSERT ON activity_logs BEGIN SELECT RAISE(ABORT, 'fixture audit failure'); END");
  expectError(() => service.createProductDraft(auth, { ...buy, stock: 8 }), 500, 'INTERNAL_SERVER_ERROR');
  assert.equal(count('products'), 0);
  db.exec('DROP TRIGGER block_log');
  const p = service.createProductDraft(auth, buy);
  const original = service.replaceOwnPriceTiers(auth, id(p.id), complete);
  db.exec(`CREATE TRIGGER damage_product AFTER INSERT ON activity_logs
    WHEN NEW.action='VENDOR_PRODUCT_PRICE_TIERS_REPLACED' BEGIN
      UPDATE products SET harga_mulai=42 WHERE product_id=NEW.target_product_id;
    END`);
  expectError(() => service.replaceOwnPriceTiers(auth, id(p.id), {
    priceTiers: [{ minQty: 10, maxQty: null, unitPrice: 13000 }],
  }), 500, 'INTERNAL_SERVER_ERROR');
  assert.deepEqual(service.getOwnProduct(auth, id(p.id)), original);
  assert.equal(count('price_tiers'), 2);
  assert.equal(count('activity_logs'), 2);
});

test('price replacement and edits preserve order and accepted quotation snapshots', t => {
  const { db, service, actor } = candidate(t);
  const { auth, vendorId } = actor('history-vendor');
  const { auth: buyer } = actor('history-buyer', null, 'STUDENT');
  const p = service.createProductDraft(auth, ask());
  db.prepare("INSERT INTO procurement_lists(user_id,nama_event) VALUES (?,'Fixture event')").run(buyer.userId);
  db.prepare("INSERT INTO orders(list_id,vendor_id,kode_order,status,total_harga) VALUES (1,?,'FIXTURE','CONFIRMED',777)").run(vendorId);
  db.prepare(`INSERT INTO order_items(order_id,product_id,qty,nama_produk_snapshot,satuan_snapshot,mekanisme_snapshot,
    harga_satuan,subtotal,transaction_type_snapshot,stock_state)
    VALUES (1,?,1,'Historical item','paket','RFQ',777,777,'PURCHASE','DEDUCTED')`).run(p.id);
  db.exec("INSERT INTO quotations(order_item_id,harga_satuan,berlaku_sampai,status) VALUES (1,777,'2026-12-17T00:00:00Z','ACCEPTED')");
  const snapshots = ['orders', 'order_items', 'quotations'].map(table => db.prepare(`SELECT * FROM ${table}`).all());
  service.updateOwnProduct(auth, id(p.id), { name: 'Edited draft', mechanism: 'TIERED' });
  service.replaceOwnPriceTiers(auth, id(p.id), complete);
  assert.deepEqual(['orders', 'order_items', 'quotations'].map(table => db.prepare(`SELECT * FROM ${table}`).all()), snapshots);
});

test('two SQLite writers serialize; retry sees committed restriction and revoked session', t => {
  const { db, service, actor, count, other } = walCandidate(t);
  const { auth } = actor('concurrent');
  const p = service.createProductDraft(auth, ask());
  other.exec('BEGIN IMMEDIATE');
  try {
    other.prepare("UPDATE products SET moderation_status='LOCKED', is_active=0 WHERE product_id=?").run(p.id);
    assert.throws(() => db.exec('BEGIN IMMEDIATE'), error => (error.errcode & 255) === 5);
    expectError(() => service.updateOwnPublication(auth, id(p.id), publish), 503, 'INTERNAL_SERVER_ERROR');
    other.exec('COMMIT');
  } finally {
    if (other.isTransaction) other.exec('ROLLBACK');
  }
  expectError(() => service.updateOwnPublication(auth, id(p.id), publish), 409, 'PRODUCT_MODERATION_LOCKED');
  other.prepare("UPDATE sessions SET revoked_at='2026-12-16T11:00:00Z' WHERE session_id=?").run(auth.sessionId);
  expectError(() => service.updateOwnProduct(auth, id(p.id), { name: 'No unauthorized write' }), 401, 'UNAUTHORIZED');
  assert.equal(count('activity_logs'), 1);
  assert.equal(db.prepare('SELECT is_active FROM products WHERE product_id=?').get(p.id).is_active, 0);
});

test('lost store eligibility hides the retained publication intent and protects the published data', t => {
  const { db, service, actor } = candidate(t);
  const { auth, vendorId } = actor('reverification');
  const p = service.createProductDraft(auth, ask());
  service.updateOwnPublication(auth, id(p.id), publish);
  const status = db.prepare('UPDATE vendors SET status_verifikasi=? WHERE vendor_id=?');
  for (const state of ['PENDING', 'REJECTED']) {
    status.run(state, vendorId);
    const hidden = service.getOwnProduct(auth, id(p.id));
    assert.equal(hidden.isPublished, true);
    assert.equal(hidden.isPubliclyVisible, false);
    expectError(() => service.updateOwnProduct(auth, id(p.id), { name: 'Held edit' }), 409, 'PRODUCT_UNPUBLISH_REQUIRED');
  }
  status.run('VERIFIED', vendorId);
  assert.equal(service.getOwnProduct(auth, id(p.id)).isPubliclyVisible, true);
});

// Persists only the test double's response. Reservation rules stay in DB-02.
function inventoryDouble(db, { assertWriteTransaction }) {
  assert.throws(assertWriteTransaction);
  return {
    changeRentalCapacity({ vendorId, productId, newCapacity }) {
      assertWriteTransaction();
      assert.equal(isImmediateTransactionActive(db), true);
      const { changes } = db.prepare('UPDATE products SET stok=? WHERE vendor_id=? AND product_id=?').run(newCapacity, vendorId, productId);
      return { outcome: 'UPDATED', changes };
    },
  };
}

test('WAL capacity adjustments honor the client snapshot in either commit order', t => {
  const { service, actor, db, other, now, count } = walCandidate(t, {
    rentalInventoryApproved: true, createInventoryRepository: inventoryDouble,
  });
  const peer = createVendorProductService({ db: other, now, persistenceApproved: true,
    rentalInventoryApproved: true, createInventoryRepository: inventoryDouble });
  const { auth } = actor('outdated-screen');
  for (const [first, second] of [[service, peer], [peer, service]]) {
    const initial = first.createProductDraft(auth, ask({ transactionType: 'RENTAL', stock: 8 }));
    const product = id(initial.id);
    expectError(() => first.updateOwnProduct(auth, product, { stock: 6 }), 400, 'VALIDATION_ERROR', 'expectedCapacity');
    assert.equal(first.updateOwnProduct(auth, product, { stock: 6, expectedCapacity: 8 }).stock, 6);
    expectError(() => second.updateOwnProduct(auth, product, { stock: 4, expectedCapacity: 8 }), 409, 'RENTAL_CAPACITY_STALE');
    expectError(() => second.updateOwnProduct(auth, product, { stock: 6, expectedCapacity: 8 }), 409, 'RENTAL_CAPACITY_STALE');
    assert.equal(second.updateOwnProduct(auth, product, { stock: 4, expectedCapacity: 6 }).stock, 4);
    assert.equal(first.getOwnProduct(auth, product).stock, 4);
  }
  assert.equal(count('activity_logs'), 6);
  assert.equal(db.isTransaction, false);
});

test('WAL audit failure rolls back adapter writes and metadata, and a peer can retry', t => {
  const { service, actor, other, now, count } = walCandidate(t, {
    rentalInventoryApproved: true, createInventoryRepository: inventoryDouble,
  });
  const peer = createVendorProductService({ db: other, now, persistenceApproved: true,
    rentalInventoryApproved: true, createInventoryRepository: inventoryDouble });
  const { auth } = actor('capacity-rollback');
  const initial = service.createProductDraft(auth, ask({ transactionType: 'RENTAL', stock: 8 }));
  const product = id(initial.id);
  other.exec("CREATE TRIGGER capacity_test_audit BEFORE INSERT ON activity_logs BEGIN SELECT RAISE(ABORT, 'fixture'); END");
  expectError(() => service.updateOwnProduct(auth, product, {
    stock: 6, expectedCapacity: 8, name: 'Uncommitted edit',
  }), 500, 'INTERNAL_SERVER_ERROR');
  assert.deepEqual(peer.getOwnProduct(auth, product), initial);
  assert.equal(count('activity_logs'), 1);
  other.exec('DROP TRIGGER capacity_test_audit');
  assert.equal(peer.updateOwnProduct(auth, product, { stock: 6, expectedCapacity: 8 }).stock, 6);
});

test('WAL publish-first order and moderation rollback preserve only committed changes', t => {
  const { service, actor, other } = walCandidate(t);
  const { auth } = actor('publish-first');
  const initial = service.createProductDraft(auth, ask());
  const product = id(initial.id);
  assert.equal(service.updateOwnPublication(auth, product, publish).isPubliclyVisible, true);
  const lock = other.prepare("UPDATE products SET is_active=0, moderation_status='LOCKED' WHERE product_id=?");
  other.exec('BEGIN IMMEDIATE');
  lock.run(initial.id);
  other.exec('ROLLBACK');
  assert.equal(service.getOwnProduct(auth, product).isPubliclyVisible, true);
  other.exec('BEGIN IMMEDIATE');
  lock.run(initial.id);
  other.exec('COMMIT');
  assert.equal(service.getOwnProduct(auth, product).isPubliclyVisible, false);
  expectError(() => service.updateOwnPublication(auth, product, publish), 409, 'PRODUCT_MODERATION_LOCKED');
});

test('overlapping legacy tiers hide an active listing and allow unpublish then explicit repair', t => {
  const { db, service, actor, count } = candidate(t);
  const { auth } = actor('legacy-overlap');
  const initial = service.createProductDraft(auth, buy);
  const product = id(initial.id);
  service.replaceOwnPriceTiers(auth, product, complete);
  service.updateOwnPublication(auth, product, publish);
  db.prepare('INSERT INTO price_tiers(product_id,min_qty,max_qty,harga_satuan) VALUES (?,11,12,40000)').run(initial.id);
  assert.equal(service.listOwnProducts(auth).items[0].isPubliclyVisible, false);
  expectError(() => service.getOwnProduct(auth, product), 409, 'PRODUCT_DATA_REPAIR_REQUIRED');
  expectError(() => service.replaceOwnPriceTiers(auth, product, complete), 409, 'PRODUCT_UNPUBLISH_REQUIRED');
  assert.equal(service.updateOwnPublication(auth, product, unpublish), null);
  assert.equal(service.updateOwnPublication(auth, product, unpublish), null);
  assert.equal(count('activity_logs'), 4);
  assert.equal(service.replaceOwnPriceTiers(auth, product, complete).isPubliclyVisible, false);
  assert.equal(service.updateOwnPublication(auth, product, publish).isPubliclyVisible, true);
});

test('unsafe legacy amounts remain private and REVIEW_REQUIRED survives repair', t => {
  const { db, service, actor } = candidate(t);
  const { auth } = actor('legacy-unsafe');
  const initial = service.createProductDraft(auth, buy);
  const product = id(initial.id);
  db.prepare("UPDATE products SET moderation_status='REVIEW_REQUIRED', harga_mulai=9007199254740992 WHERE product_id=?").run(initial.id);
  db.prepare('INSERT INTO price_tiers(product_id,min_qty,max_qty,harga_satuan) VALUES (?,10,NULL,9007199254740992)').run(initial.id);
  expectError(() => service.listOwnProducts(auth), 409, 'PRODUCT_DATA_REPAIR_REQUIRED');
  expectError(() => service.getOwnProduct(auth, product), 409, 'PRODUCT_DATA_REPAIR_REQUIRED');
  assert.equal(service.updateOwnPublication(auth, product, unpublish), null);
  const repaired = service.replaceOwnPriceTiers(auth, product, complete);
  assert.equal(repaired.startingPrice, 20000);
  assert.equal(repaired.moderationStatus, 'REVIEW_REQUIRED');
  assert.equal(repaired.isPubliclyVisible, false);
  expectError(() => service.updateOwnPublication(auth, product, publish), 409, 'PRODUCT_MODERATION_LOCKED');
});
