import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

import { isImmediateTransactionActive } from '../database/transaction.mjs';
import { createProcurementService } from '../services/procurement.service.mjs';
import { AppError } from '../utils/app-error.mjs';
import { expectError, setup } from './vendor-product-fixture.mjs';

const list = listId => ({ listId: String(listId) });
const item = (listId, itemId) => ({ ...list(listId), itemId: String(itemId) });
const event = { eventName: 'Fixture Event', eventDate: '2026-12-22', budgetIdr: 2000 };

function catalogFixture(db, actor) {
  const one = actor('fixture-shop-one');
  const two = actor('fixture-shop-two');
  const insert = db.prepare(`INSERT INTO products(vendor_id,category_id,nama,satuan,mekanisme,jenis,
    min_order,stok,transaction_type,rental_price_unit) VALUES(?,1,'Fixture','unit',?,?,2,?,?,?)`);
  return {
    purchase: insert.run(one.vendorId, 'TIERED', 'GOODS', 0, 'PURCHASE', null).lastInsertRowid,
    rental: insert.run(two.vendorId, 'TIERED', 'GOODS', 0, 'RENTAL', 'DAY').lastInsertRowid,
    service: insert.run(two.vendorId, 'RFQ', 'SERVICE', null, 'SERVICE', null).lastInsertRowid,
  };
}

function withEstimator(fixture, callback) {
  const { db, now } = fixture;
  return createProcurementService({
    db, now, marketplaceApproved: true,
    createProductsRepository(connection) {
      assert.equal(connection, db);
      const read = connection.prepare(`SELECT p.product_id AS id, p.transaction_type AS type, p.transaction_type AS transactionType,
        p.mekanisme AS mechanism, p.nama AS name, p.satuan AS unit, p.vendor_id AS vendorId,
        p.rental_price_unit AS rentalPriceUnit
        FROM products p WHERE p.product_id=? AND p.is_active=1`);
      return { findPublicById: id => read.get(id) ?? null, findMatchingPriceTiers: () => [] };
    },
    createMarketplaceService({ products, withReadSnapshot, clock }) {
      return {
        estimatePrice(productId, query) {
          return withReadSnapshot(() => {
            assert.equal(isImmediateTransactionActive(db), true);
            assert.equal(clock().getTime(), now());
            const product = products.findPublicById(productId);
            if (!product) throw new AppError({ status: 404, publicCode: 'PRODUCT_NOT_FOUND', publicMessage: 'Product not found' });
            return callback(product, query);
          });
        },
      };
    },
  });
}

function priced(product, { qty }) {
  const requiresQuotation = product.mechanism === 'RFQ';
  const rentalDays = product.type === 'RENTAL' ? 2 : null;
  return { errors: [], data: {
    productId: product.id, transactionType: product.type, mechanism: product.mechanism, quantity: qty,
    unitPrice: requiresQuotation ? null : 10, subtotal: requiresQuotation ? null : qty * 10 * (rentalDays ?? 1),
    rentalDays, isEstimate: true, requiresQuotation,
  } };
}

test('v1 list CRUD is scoped, paginated, validated, and available independently of Marketplace', t => {
  const { db, actor, now } = setup(t);
  const caller = actor('procurement-student', null, 'STUDENT').auth;
  const peer = actor('procurement-peer', null, 'STUDENT').auth;
  const vendor = actor('procurement-vendor').auth;
  const service = createProcurementService({ db, now, marketplaceApproved: true });
  expectError(() => service.listOwn(vendor), 403, 'FORBIDDEN');
  assert.deepEqual(service.listOwn(caller).pagination, { page: 1, limit: 20, totalItems: 0, totalPages: 0 });
  const first = service.createOwn(caller, event);
  const second = service.createOwn(caller, { ...event, eventName: 'Second event' });
  service.createOwn(peer, event);
  assert.deepEqual(service.listOwn(caller, { limit: '1' }).items.map(row => row.id), [second.id]);
  assert.deepEqual(service.listOwn(caller, { limit: '1', page: '2' }).items.map(row => row.id), [first.id]);
  assert.equal(service.listOwn(caller, { limit: '1', page: '3' }).items.length, 0);
  assert.equal(first.status, 'DRAFT');
  expectError(() => service.getOwn(peer, list(first.id)), 404, 'PROCUREMENT_LIST_NOT_FOUND');
  expectError(() => service.updateOwn(peer, list(first.id), { eventName: 'Intrusion' }), 404, 'PROCUREMENT_LIST_NOT_FOUND');
  expectError(() => service.createOwn(caller, { ...event, status: 'SUBMITTED' }), 400, 'VALIDATION_ERROR', 'body');
  expectError(() => service.createOwn(caller, { ...event, userId: peer.userId }), 400, 'VALIDATION_ERROR', 'body');
  expectError(() => service.createOwn(caller, { ...event, budgetIdr: Number.MAX_SAFE_INTEGER + 1 }), 400, 'VALIDATION_ERROR', 'budgetIdr');
  expectError(() => service.updateOwn(caller, list(first.id), { eventDate: '2026-02-29' }), 400, 'VALIDATION_ERROR', 'eventDate');
  expectError(() => service.listOwn(caller, { page: ['1', '2'] }), 400, 'VALIDATION_ERROR', 'page');
  assert.deepEqual(service.updateOwn(caller, list(first.id), { organization: '  Club ', eventDate: null }),
    { ...first, organization: 'Club', eventDate: null });
  assert.deepEqual(service.getOwn(caller, list(first.id)).items, []);
  expectError(() => service.addItem(caller, list(first.id), { productId: 1, qty: 2 }), 503, 'INTERNAL_SERVER_ERROR');
  db.prepare("UPDATE users SET status_akun='SUSPENDED' WHERE user_id=?").run(peer.userId);
  db.prepare("UPDATE sessions SET revoked_at='2026-12-16T11:00:00Z' WHERE session_id=?").run(caller.sessionId);
  for (const auth of [peer, caller]) expectError(() => service.listOwn(auth), 401, 'UNAUTHORIZED');
});

test('v1 persists multiple vendors, PURCHASE and RENTAL estimates, and SERVICE RFQ without stock effects', t => {
  const fixture = setup(t);
  const { db, actor } = fixture;
  const ids = catalogFixture(db, actor);
  const student = actor('procurement-items', null, 'STUDENT').auth;
  const peer = actor('procurement-items-peer', null, 'STUDENT').auth;
  const rentalDates = { rentalStartDate: '2026-12-18', rentalEndDate: '2026-12-20' };
  const service = withEstimator(fixture, (product, query) => {
    if (query.qty < 2) return { errors: [{ field: 'qty', message: 'Quantity is below the minimum order' }] };
    if (product.type === 'RENTAL') assert.deepEqual(query, { qty: 2, ...rentalDates });
    else assert.deepEqual(Object.keys(query), ['qty']);
    return priced(product, query);
  });
  const draft = service.createOwn(student, event);
  const other = service.createOwn(student, event);
  const path = list(draft.id);
  const stock = () => db.prepare('SELECT product_id,stok FROM products ORDER BY product_id').all();
  const before = stock();
  expectError(() => service.addItem(student, path, { productId: ids.purchase, qty: 1 }), 400, 'VALIDATION_ERROR', 'qty');
  for (const fields of [{ qty: Number.MAX_SAFE_INTEGER + 1 }, { qty: '3' }, { vendorId: 1 }, { estimatedUnitPrice: 10 }]) {
    expectError(() => service.addItem(student, path, { productId: ids.purchase, qty: 2, ...fields }), 400, 'VALIDATION_ERROR');
  }
  expectError(() => service.addItem(student, path, { productId: ids.purchase, qty: 2, rentalStartDate: null }),
    400, 'VALIDATION_ERROR', 'rentalStartDate');
  expectError(() => service.addItem(student, path, { productId: ids.purchase, qty: 2, serviceScheduledAt: null }),
    400, 'VALIDATION_ERROR', 'serviceScheduledAt');
  expectError(() => service.addItem(student, path, { productId: ids.service, qty: 2, serviceScheduledAt: '2026-02-30T09:00:00Z' }),
    400, 'VALIDATION_ERROR', 'serviceScheduledAt');
  const a = service.addItem(student, path, { productId: ids.purchase, qty: 2 });
  const b = service.addItem(student, path, { productId: ids.rental, qty: 2, ...rentalDates });
  const c = service.addItem(student, path, { productId: ids.service, qty: 2, serviceScheduledAt: '2026-12-22T09:00:00Z' });
  assert.equal(a.estimate.subtotal, 20);
  assert.equal(b.estimate.subtotal, 40);
  assert.equal(b.estimate.rentalDays, 2);
  assert.equal(c.estimate.requiresQuotation, true);
  assert.equal(c.item.estimatedUnitPrice, null);
  assert.deepEqual(service.getOwn(student, path).items.map(row => row.productId), Object.values(ids));
  expectError(() => service.changeItem(peer, item(draft.id, a.item.id), { qty: 3 }), 404, 'PROCUREMENT_LIST_NOT_FOUND');
  expectError(() => service.removeItem(student, item(other.id, a.item.id)), 404, 'PROCUREMENT_ITEM_NOT_FOUND');
  expectError(() => service.addItem(student, path, { productId: ids.purchase, qty: 3 }), 409, 'PROCUREMENT_ITEM_DUPLICATE');
  const changed = service.changeItem(student, item(draft.id, a.item.id), { qty: 3, customSpecification: 'Blue' });
  assert.equal(changed.estimate.subtotal, 30);
  assert.equal(changed.item.customSpecification, 'Blue');
  db.prepare('UPDATE products SET is_active=0 WHERE product_id=?').run(ids.purchase);
  expectError(() => service.changeItem(student, item(draft.id, a.item.id), { qty: 4 }), 404, 'PRODUCT_NOT_FOUND');
  const independent = createProcurementService({ db, now: fixture.now });
  assert.equal(independent.removeItem(student, item(draft.id, a.item.id)), null);
  assert.deepEqual(stock().map(row => row.stok), before.map(row => row.stok));
  assert.equal(fixture.count('orders'), 0);
});

test('v1 passes date and overflow errors through the Marketplace boundary without creating items', t => {
  const fixture = setup(t);
  const ids = catalogFixture(fixture.db, fixture.actor);
  const auth = fixture.actor('procurement-estimate-errors', null, 'STUDENT').auth;
  const service = withEstimator(fixture, (product, query) => {
    if (product.type === 'RENTAL') {
      assert.equal(query.rentalStartDate, '2026-02-29');
      assert.equal(query.rentalEndDate, '2026-02-28');
      return { errors: [{ field: 'rentalStartDate', message: 'Invalid rental interval' }] };
    }
    assert.equal(query.qty, Number.MAX_SAFE_INTEGER);
    return { errors: [{ field: 'qty', message: 'Estimate exceeds safe integer range' }] };
  });
  const path = list(service.createOwn(auth, event).id);
  expectError(() => service.addItem(auth, path, { productId: ids.rental, qty: 2,
    rentalStartDate: '2026-02-29', rentalEndDate: '2026-02-28' }), 400, 'VALIDATION_ERROR', 'rentalStartDate');
  expectError(() => service.addItem(auth, path, { productId: ids.purchase, qty: Number.MAX_SAFE_INTEGER }),
    400, 'VALIDATION_ERROR', 'qty');
  assert.equal(fixture.count('procurement_items'), 0);
});

test('v1 rolls back failed authoritative rereads and preserves lists referenced by soft-deleted history', t => {
  const fixture = setup(t);
  const { db, actor } = fixture;
  const ids = catalogFixture(db, actor);
  const auth = actor('procurement-rollback', null, 'STUDENT').auth;
  const service = withEstimator(fixture, priced);
  const draft = service.createOwn(auth, event);
  const path = list(draft.id);
  db.exec("CREATE TRIGGER test_change_estimate AFTER INSERT ON procurement_items BEGIN UPDATE procurement_items SET estimasi_harga_satuan=99 WHERE item_id=NEW.item_id; END");
  expectError(() => service.addItem(auth, path, { productId: ids.purchase, qty: 2 }), 500, 'INTERNAL_SERVER_ERROR');
  assert.equal(fixture.count('procurement_items'), 0);
  db.exec('DROP TRIGGER test_change_estimate');
  const created = service.addItem(auth, path, { productId: ids.purchase, qty: 2 }).item;
  db.prepare(`INSERT INTO orders(list_id,vendor_id,kode_order,status,deleted_at)
    SELECT ?, vendor_id,'FIXTURE','CANCELLED','2026-12-16T12:00:00Z' FROM products WHERE product_id=?`).run(draft.id, ids.purchase);
  db.prepare(`INSERT INTO order_items(order_id,product_id,qty,nama_produk_snapshot,satuan_snapshot,mekanisme_snapshot,
    harga_satuan,subtotal,transaction_type_snapshot,stock_state)
    VALUES(1,?,2,'Fixture snapshot','unit','RFQ',10,20,'PURCHASE','NOT_APPLIED')`).run(ids.purchase);
  db.exec("INSERT INTO quotations(order_item_id,harga_satuan,berlaku_sampai,status) VALUES(1,10,'2026-12-17T00:00:00Z','ACCEPTED')");
  const history = () => ['orders', 'order_items', 'quotations'].map(table => db.prepare(`SELECT * FROM ${table}`).all());
  const before = history();
  expectError(() => service.updateOwn(auth, path, { eventName: 'Blocked' }), 409, 'PROCUREMENT_LIST_NOT_EDITABLE');
  expectError(() => service.removeItem(auth, item(draft.id, created.id)), 409, 'PROCUREMENT_LIST_NOT_EDITABLE');
  expectError(() => service.checkout(auth, path, {}), 409, 'PROCUREMENT_LIST_NOT_EDITABLE');
  assert.deepEqual(service.getOwn(auth, path).items, [created]);
  assert.deepEqual(history(), before);
  const submitted = service.createOwn(auth, event);
  db.prepare("UPDATE procurement_lists SET status='SUBMITTED' WHERE list_id=?").run(submitted.id);
  expectError(() => service.addItem(auth, list(submitted.id), { productId: ids.purchase, qty: 2 }),
    409, 'PROCUREMENT_LIST_NOT_EDITABLE');
});

test('v1 WAL keeps count and page in one snapshot under an attempted peer commit', t => {
  const directory = mkdtempSync(join(tmpdir(), 'procurement-wal-'));
  const path = join(directory, 'fixture.sqlite');
  const { db, actor, now } = setup(t, { path });
  const auth = actor('procurement-wal', null, 'STUDENT').auth;
  assert.equal(db.prepare('PRAGMA journal_mode=WAL').get().journal_mode, 'wal');
  const peer = new DatabaseSync(path);
  t.after(() => { peer.close(); rmSync(directory, { recursive: true, force: true }); });
  peer.exec('PRAGMA busy_timeout=0');
  assert.equal(peer.prepare('PRAGMA journal_mode').get().journal_mode, 'wal');
  const insert = peer.prepare("INSERT INTO procurement_lists(user_id,nama_event) VALUES (?,'Peer Event')");
  const prepare = db.prepare;
  let tried = false;
  db.prepare = function (sql) {
    const statement = prepare.call(this, sql);
    if (sql.includes('ORDER BY l.list_id DESC')) {
      const all = statement.all;
      statement.all = function (...args) {
        const rows = all.apply(this, args);
        if (!tried) {
          assert.throws(() => insert.run(auth.userId), error => (error.errcode & 255) === 5);
          tried = true;
        }
        return rows;
      };
    }
    return statement;
  };
  const service = createProcurementService({ db, now });
  service.createOwn(auth, event);
  const snapshot = service.listOwn(auth);
  assert.equal(snapshot.items.length, 1);
  assert.equal(snapshot.pagination.totalItems, 1);
  assert.equal(tried, true);
  insert.run(auth.userId);
  assert.equal(service.listOwn(auth).pagination.totalItems, 2);
});

test('checkout creates one order per vendor, reprices per line, and persists stable snapshots and history', t => {
  const fixture = setup(t);
  const { db, actor } = fixture;
  const catalog = catalogFixture(db, actor);
  const auth = actor('checkout-student', null, 'STUDENT').auth;
  const peer = actor('checkout-peer', null, 'STUDENT').auth;
  let value = 10;
  const service = withEstimator(fixture, (product, query) => {
    const result = priced(product, query);
    if (!result.data.requiresQuotation) {
      result.data.unitPrice = value;
      result.data.subtotal = value * query.qty * (result.data.rentalDays ?? 1);
    }
    return result;
  });
  const path = list(service.createOwn(auth, { ...event, budgetIdr: 1 }).id);
  const add = (productId, fields = {}) => service.addItem(auth, path, { productId, qty: 2, ...fields });
  const a = add(catalog.purchase, { customSpecification: '  Blue ' });
  const b = add(catalog.purchase, { customSpecification: 'Red' });
  expectError(() => add(catalog.purchase, { customSpecification: 'Blue' }), 409, 'PROCUREMENT_ITEM_DUPLICATE');
  expectError(() => service.changeItem(auth, item(path.listId, b.item.id), { customSpecification: ' Blue ' }),
    409, 'PROCUREMENT_ITEM_DUPLICATE');
  add(catalog.rental, { rentalStartDate: '2026-12-18', rentalEndDate: '2026-12-20' });
  add(catalog.rental, { rentalStartDate: '2026-12-19', rentalEndDate: '2026-12-21' });
  add(catalog.service, { serviceScheduledAt: '2026-12-22T09:00:00Z' });
  expectError(() => add(catalog.service, { serviceScheduledAt: '2026-12-22T09:00:00.000Z' }),
    409, 'PROCUREMENT_ITEM_DUPLICATE');
  assert.equal(a.item.estimatedUnitPrice, 10);
  value = 25;
  expectError(() => service.checkout(peer, path, {}), 404, 'PROCUREMENT_LIST_NOT_FOUND');
  expectError(() => service.checkout(auth, path, { vendorId: 2 }), 400, 'VALIDATION_ERROR', 'body');
  const result = service.checkout(auth, path, {});
  assert.equal(result.status, 'SUBMITTED');
  const [purchase, mixed] = result.orders;
  assert.deepEqual(result.orders.map(row => [row.vendorId, row.status, row.totalIdr, row.pricingComplete]),
    [[1, 'PENDING', 100, true], [2, 'WAITING_QUOTE', null, false]]);
  assert.deepEqual(purchase.items.map(row => [row.qty, row.unitPrice, row.stockState]),
    [[2, 25, 'NOT_APPLIED'], [2, 25, 'NOT_APPLIED']]);
  assert.deepEqual(mixed.items.map(row => [row.transactionType, row.subtotal, row.rentalDays, row.rentalPriceUnit]),
    [['RENTAL', 100, 2, 'DAY'], ['RENTAL', 100, 2, 'DAY'], ['SERVICE', null, null, null]]);
  assert.equal(mixed.items[2].unitPrice, null);
  assert.equal(mixed.items[2].serviceScheduledAt, '2026-12-22T09:00:00Z');
  assert.equal(fixture.count('order_status_histories'), 2);
  for (const order of result.orders) {
    assert.deepEqual(order.history.map(row => row.status), [order.status]);
    assert.equal(Object.hasOwn(order.history[0], 'actorId'), false);
  }
  assert.deepEqual(db.prepare('SELECT stok FROM products ORDER BY product_id').all().map(row => row.stok), [0, 0, null]);
  assert.equal(fixture.count('quotations'), 0);
  expectError(() => service.checkout(auth, path, {}), 409, 'PROCUREMENT_LIST_NOT_EDITABLE');
  expectError(() => service.updateOwn(auth, path, { eventName: 'Closed' }), 409, 'PROCUREMENT_LIST_NOT_EDITABLE');
  expectError(() => service.getOrder(peer, { orderId: String(purchase.id) }), 404, 'ORDER_NOT_FOUND');
  assert.equal(service.listOrders(peer).pagination.totalItems, 0);
  assert.equal(service.listOrders(auth, { limit: '1', page: '2' }).items[0].id, purchase.id);
  db.exec("UPDATE products SET nama='Changed', satuan='Other', is_active=0, harga_mulai=500");
  assert.deepEqual(service.getOrder(auth, { orderId: String(purchase.id) }), purchase);
  db.prepare('UPDATE orders SET deleted_at=? WHERE order_id=?').run(purchase.createdAt, purchase.id);
  expectError(() => service.getOrder(auth, { orderId: String(purchase.id) }), 404, 'ORDER_NOT_FOUND');
});

test('checkout rejects invalid lifecycle, revoked sessions, unavailable catalog and missing or past SERVICE schedule', t => {
  const fixture = setup(t);
  const { db, actor, now } = fixture;
  const ids = catalogFixture(db, actor);
  const auth = actor('checkout-lifecycle', null, 'STUDENT').auth;
  const vendor = actor('checkout-vendor').auth;
  const service = withEstimator(fixture, priced);
  const draft = list(service.createOwn(auth, event).id);
  expectError(() => service.checkout(vendor, draft, {}), 403, 'FORBIDDEN');
  expectError(() => service.checkout(auth, draft, {}), 409, 'PROCUREMENT_LIST_EMPTY');
  const created = service.addItem(auth, draft, { productId: ids.service, qty: 2 }).item;
  expectError(() => service.checkout(auth, draft, {}), 400, 'VALIDATION_ERROR', 'serviceScheduledAt');
  service.changeItem(auth, item(draft.listId, created.id), { serviceScheduledAt: '2026-12-15T09:00:00Z' });
  expectError(() => service.checkout(auth, draft, {}), 400, 'VALIDATION_ERROR', 'serviceScheduledAt');
  service.changeItem(auth, item(draft.listId, created.id), { serviceScheduledAt: '2026-12-22T09:00:00Z' });
  const offline = createProcurementService({ db, now });
  expectError(() => offline.checkout(auth, draft, {}), 503, 'INTERNAL_SERVER_ERROR');
  db.prepare('UPDATE products SET is_active=0 WHERE product_id=?').run(ids.service);
  expectError(() => service.checkout(auth, draft, {}), 404, 'PRODUCT_NOT_FOUND');
  db.prepare("UPDATE users SET status_akun='SUSPENDED' WHERE user_id=?").run(auth.userId);
  expectError(() => service.checkout(auth, draft, {}), 401, 'UNAUTHORIZED');
  db.prepare("UPDATE users SET status_akun='ACTIVE' WHERE user_id=?").run(auth.userId);
  db.prepare("UPDATE sessions SET revoked_at='2026-12-16T11:00:00Z' WHERE session_id=?").run(auth.sessionId);
  expectError(() => service.checkout(auth, draft, {}), 401, 'UNAUTHORIZED');
  assert.equal(fixture.count('orders'), 0);
});

test('checkout rolls back all vendor groups on persistence failure or aggregate overflow', t => {
  const fixture = setup(t);
  const { db, actor } = fixture;
  const ids = catalogFixture(db, actor);
  const auth = actor('checkout-rollback', null, 'STUDENT').auth;
  let overflow = false;
  const service = withEstimator(fixture, (product, query) => {
    const result = priced(product, query);
    if (overflow) {
      result.data.unitPrice = 2 ** 51;
      result.data.subtotal = query.qty * result.data.unitPrice * (result.data.rentalDays ?? 1);
    }
    return result;
  });
  const draft = list(service.createOwn(auth, event).id);
  for (const color of ['Blue', 'Red']) {
    service.addItem(auth, draft, { productId: ids.purchase, qty: 2, customSpecification: color });
  }
  service.addItem(auth, draft, { productId: ids.rental, qty: 1,
    rentalStartDate: '2026-12-18', rentalEndDate: '2026-12-20' });
  const verifyRollback = () => {
    for (const name of ['orders', 'order_items', 'order_status_histories']) assert.equal(fixture.count(name), 0);
    assert.equal(service.getOwn(auth, draft).status, 'DRAFT');
  };
  db.exec("CREATE TRIGGER fail_second_checkout BEFORE INSERT ON orders WHEN NEW.vendor_id=2 BEGIN SELECT RAISE(ABORT,'fixture'); END");
  expectError(() => service.checkout(auth, draft, {}), 500, 'INTERNAL_SERVER_ERROR');
  verifyRollback();
  db.exec('DROP TRIGGER fail_second_checkout');
  overflow = true;
  expectError(() => service.checkout(auth, draft, {}), 409, 'ORDER_TOTAL_OVERFLOW');
  verifyRollback();
  overflow = false;
  const submitted = service.checkout(auth, draft, {});
  assert.equal(submitted.orders.length, 2);
  assert.equal(fixture.count('order_status_histories'), 2);
});

test('concurrent checkout on two WAL connections yields busy then a lifecycle conflict', t => {
  const dir = mkdtempSync(join(tmpdir(), 'checkout-wal-'));
  const path = join(dir, 'fixture.sqlite');
  const fixture = setup(t, { path });
  const { db, actor, now } = fixture;
  const ids = catalogFixture(db, actor);
  const auth = actor('checkout-wal', null, 'STUDENT').auth;
  assert.equal(db.prepare('PRAGMA journal_mode=WAL').get().journal_mode, 'wal');
  const other = new DatabaseSync(path);
  t.after(() => { other.close(); rmSync(dir, { recursive: true, force: true }); });
  other.exec('PRAGMA busy_timeout=0');
  assert.equal(other.prepare('PRAGMA journal_mode').get().journal_mode, 'wal');
  const peer = withEstimator({ db: other, now }, priced);
  let compete = false;
  let draft;
  const service = withEstimator(fixture, (product, query) => {
    if (compete) expectError(() => peer.checkout(auth, draft, {}), 503, 'INTERNAL_SERVER_ERROR');
    return priced(product, query);
  });
  draft = list(service.createOwn(auth, event).id);
  service.addItem(auth, draft, { productId: ids.purchase, qty: 2 });
  compete = true;
  assert.equal(service.checkout(auth, draft, {}).orders.length, 1);
  expectError(() => peer.checkout(auth, draft, {}), 409, 'PROCUREMENT_LIST_NOT_EDITABLE');
  assert.equal(fixture.count('orders'), 1);
  assert.equal(fixture.count('order_status_histories'), 1);
});
