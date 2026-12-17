import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

import { createApp } from '../app.mjs';
import { migrateV2Fixture } from '../repositories/katalog-fixture.mjs';
import { createTransactionRunner, isImmediateTransactionActive } from '../database/transaction.mjs';
import { createCategoriesRepository } from '../repositories/categories.mjs';
import {
  JENIS_DB_V2 as JENIS_DB, tambahKategori, tambahProduk, tambahProdukLama, tambahTier, tambahUser, tambahVendor,
} from '../repositories/katalog-fixture.mjs';
import { createProductsRepository } from '../repositories/products.mjs';
import { createSessionsRepository } from '../repositories/sessions.mjs';
import { createVendorsRepository } from '../repositories/vendors.mjs';
import { createMarketplaceRuntime } from '../runtime/marketplace-runtime.mjs';
import { createMarketplaceService } from '../services/marketplace.service.mjs';
import { createProcurementService } from '../services/procurement.service.mjs';
import { expectError } from './vendor-product-fixture.mjs';

const instant = '2026-12-16T17:00:00.000Z'; // 17 December at midnight WIB
const schedule = '2026-12-18T02:00:00Z';
const rentalDates = { rentalStartDate: '2026-12-17', rentalEndDate: '2026-12-19' };
const event = { eventName: 'Fixture event', eventDate: '2026-12-22' };
const [[, openFresh], [, openMigrated]] = JENIS_DB;

function actor(db, role = 'STUDENT') {
  const userId = tambahUser(db, { role });
  const sessionId = createSessionsRepository(db).createSession({
    userId, tokenHash: userId.toString(16).padStart(64, '0'), purpose: 'LOGIN',
    expiresAt: '2026-12-31T00:00:00Z',
  });
  return { userId, sessionId, role };
}

function setup(db, { now = () => Date.parse(instant), clock = () => new Date(now()) } = {}) {
  const categoryId = tambahKategori(db, 'Event equipment', 'Fixture category');
  const firstVendor = tambahVendor(db, { nama: 'Fixture Supply', alamat: 'Fixture private address' });
  const secondVendor = tambahVendor(db);
  const purchase = tambahProduk(db, {
    categoryId, vendorId: firstVendor, nama: 'Event kit', spesifikasi: 'Fixture kit', minOrder: 2,
  });
  tambahTier(db, purchase, 2, 4, 1000);
  tambahTier(db, purchase, 5, 8, 800);
  const rental = tambahProduk(db, { categoryId, vendorId: secondVendor, tipe: 'RENTAL', stok: 1, hargaMulai: 300 });
  tambahTier(db, rental, 1, null, 300);
  const tiered = tambahProduk(db, { categoryId, vendorId: secondVendor, tipe: 'SERVICE', hargaMulai: 450 });
  tambahTier(db, tiered, 1, null, 450);
  const rfq = tambahProduk(db, {
    categoryId, vendorId: secondVendor, tipe: 'SERVICE', mekanisme: 'RFQ', hargaMulai: null,
  });

  const marketplace = createMarketplaceRuntime({
    db, createProductsRepository, createCategoriesRepository, createVendorsRepository, clock,
  });
  const service = createProcurementService({
    db, now, marketplaceApproved: true, createProductsRepository, createMarketplaceService,
  });
  const student = actor(db);
  const draft = (auth = student) => ({ listId: String(service.createOwn(auth, event).id) });
  const add = (list, productId, qty, fields = {}) => service.addItem(student, list, { productId, qty, ...fields });
  const checkout = list => service.checkout(student, list, {});
  return {
    service, student, marketplace, categoryId, firstVendor, secondVendor, purchase, rental, tiered, rfq, draft, add, checkout,
  };
}

function orderCounts(db) {
  return db.prepare(`SELECT
    (SELECT count(*) FROM orders) AS orders,
    (SELECT count(*) FROM order_items) AS items,
    (SELECT count(*) FROM order_status_histories) AS history`).get();
}

for (const [label, open] of JENIS_DB) {
  test(`C01 catalogue repositories produce Marketplace DTOs on ${label}`, async t => {
    let legacyId;
    const db = await open(t, open === openMigrated ? legacy => {
      const vendorId = tambahVendor(legacy);
      const categoryId = tambahKategori(legacy);
      legacyId = tambahProdukLama(legacy, { vendorId, categoryId });
    } : undefined);
    const { marketplace: { marketplaceService }, categoryId, firstVendor, purchase, rental, rfq } = setup(db);
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 2);
    assert.ok(marketplaceService.listCategories().some(row =>
      row.id === categoryId && row.name === 'Event equipment' && row.description === 'Fixture category'));
    const page = marketplaceService.listProducts({ page: 1, limit: 2, sort: 'price_asc' });
    assert.deepEqual(page.pagination, { page: 1, limit: 2, totalItems: 4, totalPages: 2 });
    assert.deepEqual(page.items.map(row => row.transactionType), ['RENTAL', 'SERVICE']);
    assert.deepEqual(marketplaceService.getProduct(purchase), {
      id: purchase, name: 'Event kit', description: 'Fixture kit',
      category: { id: categoryId, name: 'Event equipment' },
      vendor: { id: firstVendor, name: 'Fixture Supply', verificationStatus: 'VERIFIED' },
      transactionType: 'PURCHASE', mechanism: 'TIERED', unit: 'pcs', minOrder: 2,
      startingPrice: 1000, stock: 10, rentalPriceUnit: null,
      priceTiers: [{ minQty: 2, maxQty: 4, unitPrice: 1000 }, { minQty: 5, maxQty: 8, unitPrice: 800 }],
    });
    assert.equal(marketplaceService.getProduct(rental).rentalPriceUnit, 'DAY');
    assert.deepEqual(marketplaceService.getPriceTiers(rfq), []);
    if (legacyId !== undefined) {
      assert.equal(db.prepare('SELECT transaction_type FROM products WHERE product_id=?').get(legacyId).transaction_type, null);
      expectError(() => marketplaceService.getProduct(legacyId), 404, 'PRODUCT_NOT_FOUND');
    }
  });

  test(`C05 checkout persists one order per vendor on ${label}`, async t => {
    const db = await open(t);
    const { service, student, purchase, rental, tiered, firstVendor, secondVendor, draft, add, checkout } = setup(db);
    const list = draft();
    add(list, purchase, 3, { customSpecification: 'Blue' });
    add(list, rental, 2, rentalDates);
    add(list, tiered, 1, { serviceScheduledAt: schedule });
    const result = checkout(list);
    assert.equal(result.status, 'SUBMITTED');
    assert.equal(result.listId, Number(list.listId));
    assert.deepEqual(result.orders.map(order => [order.vendorId, order.status, order.totalIdr]), [
      [firstVendor, 'PENDING', 3000], [secondVendor, 'PENDING', 1650],
    ]);
    const [first, second] = result.orders;
    assert.deepEqual(first.items, [{
      id: first.items[0].id, productId: purchase, productName: 'Event kit', unit: 'pcs',
      transactionType: 'PURCHASE', mechanism: 'TIERED', qty: 3, customSpecification: 'Blue',
      unitPrice: 1000, subtotal: 3000, rentalStartDate: null, rentalEndDate: null, rentalDays: null,
      rentalPriceUnit: null, serviceScheduledAt: null, stockState: 'NOT_APPLIED',
    }]);
    assert.deepEqual(second.items.map(row => [row.productId, row.subtotal, row.rentalDays, row.serviceScheduledAt]), [
      [rental, 1200, 2, null], [tiered, 450, null, schedule],
    ]);
    for (const order of result.orders) {
      assert.equal(order.neededDate, event.eventDate);
      assert.equal(order.createdAt, instant);
      assert.deepEqual(order.history, [{ id: order.history[0].id, status: 'PENDING', changedAt: instant }]);
      assert.deepEqual(service.getOrder(student, { orderId: String(order.id) }), order);
    }
    assert.deepEqual(Object.values(orderCounts(db)), [2, 3, 2]);
    assert.deepEqual(db.prepare('SELECT changed_by FROM order_status_histories ORDER BY history_id')
      .all().map(row => row.changed_by), [student.userId, student.userId]);
    assert.equal(service.getOwn(student, list).status, 'SUBMITTED');
    expectError(() => checkout(list), 409, 'PROCUREMENT_LIST_NOT_EDITABLE');
  });
}

test('C02 PURCHASE estimates price tiers at inclusive boundaries and enforce the minimum', async t => {
  const { draft, add, purchase } = setup(await openFresh(t));
  for (const [qty, unitPrice, subtotal] of [[2, 1000, 2000], [4, 1000, 4000], [5, 800, 4000], [8, 800, 6400]]) {
    const { item, estimate } = add(draft(), purchase, qty);
    assert.equal(item.estimatedUnitPrice, unitPrice);
    assert.deepEqual(estimate, {
      productId: purchase, transactionType: 'PURCHASE', mechanism: 'TIERED', quantity: qty,
      unitPrice, subtotal, rentalDays: null, isEstimate: true, requiresQuotation: false,
    });
  }
  expectError(() => add(draft(), purchase, 0), 400, 'VALIDATION_ERROR', 'qty');
  expectError(() => add(draft(), purchase, 1), 400, 'VALIDATION_ERROR', 'qty');
  expectError(() => add(draft(), purchase, 9), 409, 'PRICE_TIER_NOT_FOUND');
});

test('C03 RENTAL uses half-open dates, daily prices and the WIB calendar', async t => {
  const db = await openFresh(t);
  const { draft, add, rental, checkout } = setup(db);
  const list = draft();
  for (const [fields, field] of [
    [{}, 'rentalStartDate'],
    [{ rentalStartDate: '2026-12-16', rentalEndDate: '2026-12-17' }, 'rentalStartDate'],
    [{ ...rentalDates, rentalEndDate: '2026-12-17' }, 'rentalEndDate'],
    [{ ...rentalDates, rentalEndDate: '2026-12-32' }, 'rentalEndDate'],
    [{ rentalStartDate: '2026-12-32', rentalEndDate: '2027-01-02' }, 'rentalStartDate'],
  ]) expectError(() => add(list, rental, 2, fields), 400, 'VALIDATION_ERROR', field);
  assert.equal(db.prepare('SELECT count(*) AS n FROM procurement_items').get().n, 0);
  const overnight = add(draft(), rental, 2, { ...rentalDates, rentalEndDate: '2026-12-18' }).estimate;
  assert.deepEqual([overnight.rentalDays, overnight.subtotal], [1, 600]);
  const { item, estimate } = add(list, rental, 2, rentalDates);
  assert.equal(item.estimatedUnitPrice, 300);
  assert.deepEqual([estimate.rentalDays, estimate.subtotal], [2, 1200]);
  const [order] = checkout(list).orders;
  const [line] = order.items;
  assert.deepEqual([line.rentalStartDate, line.rentalEndDate, line.rentalDays, line.rentalPriceUnit, line.unitPrice, line.subtotal],
    ['2026-12-17', '2026-12-19', 2, 'DAY', 300, 1200]);
});

test('C04 SERVICE TIERED and RFQ both require valid current or future scheduling at checkout', async t => {
  const db = await openFresh(t);
  const { service, student, tiered, rfq, draft, add, checkout } = setup(db);
  for (const [productId, unitPrice, subtotal, requiresQuotation] of [[tiered, 450, 900, false], [rfq, null, null, true]]) {
    const list = draft();
    const before = orderCounts(db);
    const { item, estimate } = add(list, productId, 2);
    const params = { ...list, itemId: String(item.id) };
    assert.deepEqual([estimate.unitPrice, estimate.subtotal, estimate.requiresQuotation], [unitPrice, subtotal, requiresQuotation]);
    expectError(() => checkout(list), 400, 'VALIDATION_ERROR', 'serviceScheduledAt');
    service.changeItem(student, params, { serviceScheduledAt: '2026-12-16T16:59:59Z' });
    expectError(() => checkout(list), 400, 'VALIDATION_ERROR', 'serviceScheduledAt');
    assert.deepEqual(orderCounts(db), before);
    assert.equal(service.getOwn(student, list).status, 'DRAFT');
    service.changeItem(student, params, { serviceScheduledAt: schedule });
    const [order] = checkout(list).orders;
    assert.equal(order.items[0].serviceScheduledAt, schedule);
    assert.equal(order.status, requiresQuotation ? 'WAITING_QUOTE' : 'PENDING');
  }
});

test('C06 mixed RFQ preserves priced lines and leaves only the affected vendor total null', async t => {
  const { purchase, tiered, rfq, draft, add, checkout } = setup(await openFresh(t));
  const list = draft();
  add(list, purchase, 5);
  add(list, tiered, 2, { serviceScheduledAt: schedule });
  add(list, rfq, 1, { serviceScheduledAt: schedule });
  const [complete, mixed] = checkout(list).orders;
  assert.deepEqual([complete.status, complete.totalIdr, complete.pricingComplete], ['PENDING', 4000, true]);
  assert.deepEqual([mixed.status, mixed.totalIdr, mixed.pricingComplete], ['WAITING_QUOTE', null, false]);
  assert.deepEqual(mixed.items.map(row => [row.productId, row.unitPrice, row.subtotal]), [[tiered, 450, 900], [rfq, null, null]]);
  assert.equal(mixed.history[0].status, 'WAITING_QUOTE');
});

test('C07 checkout reprices from the current catalogue and ignores the stored estimate', async t => {
  const db = await openFresh(t);
  const { purchase, service, student, draft, add, checkout } = setup(db);
  const list = draft();
  assert.equal(add(list, purchase, 2).item.estimatedUnitPrice, 1000);
  db.prepare('UPDATE price_tiers SET harga_satuan=? WHERE product_id=? AND min_qty=?').run(1350, purchase, 2);
  assert.equal(service.getOwn(student, list).items[0].estimatedUnitPrice, 1000);
  const [order] = checkout(list).orders;
  assert.deepEqual([order.items[0].unitPrice, order.items[0].subtotal, order.totalIdr], [1350, 2700, 2700]);
});

test('C08 checkout rejects items that lose public eligibility without persisting any order', async t => {
  const db = await openFresh(t);
  const { purchase, rental, secondVendor, service, student, draft, add, checkout } = setup(db);
  const vendorUser = db.prepare('SELECT user_id FROM vendors WHERE vendor_id=?').get(secondVendor).user_id;
  const list = draft();
  add(list, purchase, 2);
  add(list, rental, 1, rentalDates);
  const before = orderCounts(db);
  for (const [sql, id, disabled, enabled] of [
    ['UPDATE products SET is_active=? WHERE product_id=?', rental, 0, 1],
    ['UPDATE vendors SET status_verifikasi=? WHERE vendor_id=?', secondVendor, 'PENDING', 'VERIFIED'],
    ['UPDATE users SET status_akun=? WHERE user_id=?', vendorUser, 'SUSPENDED', 'ACTIVE'],
    ['UPDATE users SET role=? WHERE user_id=?', vendorUser, 'STUDENT', 'VENDOR'],
  ]) {
    const update = db.prepare(sql);
    update.run(disabled, id);
    expectError(() => checkout(list), 404, 'PRODUCT_NOT_FOUND');
    assert.deepEqual(orderCounts(db), before);
    assert.equal(service.getOwn(student, list).status, 'DRAFT');
    update.run(enabled, id);
  }
  assert.equal(checkout(list).orders.length, 2);
});

test('C09 configuration identity rejects duplicates and checkout prices separate lines independently', async t => {
  const { purchase, service, student, draft, add, checkout } = setup(await openFresh(t));
  const list = draft();
  add(list, purchase, 3, { customSpecification: 'Blue' });
  expectError(() => add(list, purchase, 5, { customSpecification: ' Blue ' }), 409, 'PROCUREMENT_ITEM_DUPLICATE');
  const { item } = add(list, purchase, 3, { customSpecification: 'Green' });
  expectError(() => service.changeItem(student, { ...list, itemId: String(item.id) },
    { customSpecification: 'Blue' }), 409, 'PROCUREMENT_ITEM_DUPLICATE');
  const [order] = checkout(list).orders;
  assert.deepEqual(order.items.map(row => [row.productId, row.customSpecification, row.qty, row.unitPrice, row.subtotal]), [
    [purchase, 'Blue', 3, 1000, 3000], [purchase, 'Green', 3, 1000, 3000],
  ]);
  assert.equal(order.totalIdr, 6000);
});

test('C10 checkout changes neither purchase stock nor rental capacity', async t => {
  const db = await openFresh(t);
  const { purchase, rental, draft, add, checkout } = setup(db);
  const list = draft();
  add(list, purchase, 2);
  add(list, rental, 2, rentalDates); // Greater than fixture capacity.
  const stock = db.prepare('SELECT stok FROM products WHERE product_id IN (?,?) ORDER BY product_id');
  const changes = db.prepare('SELECT total_changes() AS n');
  const before = changes.get().n;
  const result = checkout(list);
  assert.deepEqual(stock.all(purchase, rental).map(row => row.stok), [10, 1]);
  assert.deepEqual(result.orders.map(order => order.items[0].stockState), ['NOT_APPLIED', null]);
  // Two orders, items and histories, plus the list status update.
  assert.equal(changes.get().n - before, 7);
});

test('C11 second vendor failure rolls back the first vendor writes and allows retry', async t => {
  const db = await openFresh(t);
  const { purchase, rental, service, student, draft, add, checkout } = setup(db);
  const list = draft();
  add(list, purchase, 2);
  const dates = { ...rentalDates, rentalEndDate: '2026-12-18' };
  add(list, rental, 1, dates);
  add(list, rental, 1, { ...dates, customSpecification: 'Separate configuration' });
  const price = db.prepare('UPDATE price_tiers SET harga_satuan=? WHERE product_id=?');
  price.run(5_000_000_000_000_000, rental);
  const before = orderCounts(db);
  const changes = db.prepare('SELECT total_changes() AS n');
  const priorChanges = changes.get().n;
  expectError(() => checkout(list), 409, 'ORDER_TOTAL_OVERFLOW');
  assert.equal(changes.get().n - priorChanges, 3); // First vendor's order, item and history were written.
  assert.deepEqual(orderCounts(db), before);
  const reread = service.getOwn(student, list);
  assert.equal(reread.status, 'DRAFT');
  assert.equal(reread.items.length, 3);
  price.run(300, rental);
  assert.equal(checkout(list).orders.length, 2);
});

test('C12 student order reads enforce ownership, pagination, history and soft deletes', async t => {
  const db = await openFresh(t);
  const { purchase, service, student, draft, add, checkout } = setup(db);
  const makeOrder = () => {
    const list = draft();
    add(list, purchase, 2);
    return checkout(list).orders[0];
  };
  const first = makeOrder();
  const second = makeOrder();
  const path = { orderId: String(first.id) };
  const peer = actor(db);
  const peerDraft = draft(peer);
  service.addItem(peer, peerDraft, { productId: purchase, qty: 2 });
  const peerOrder = service.checkout(peer, peerDraft, {}).orders[0];
  expectError(() => service.getOrder(peer, path), 404, 'ORDER_NOT_FOUND');
  expectError(() => service.getOrder(student, { orderId: String(peerOrder.id) }), 404, 'ORDER_NOT_FOUND');
  const page = service.listOrders(student, { limit: '1' });
  assert.deepEqual(page.pagination, { page: 1, limit: 1, totalItems: 2, totalPages: 2 });
  assert.deepEqual(page.items.map(row => row.id), [second.id]);
  assert.deepEqual(service.listOrders(student, { page: '2', limit: '1' }).items.map(row => row.id), [first.id]);

  db.prepare('UPDATE products SET nama=?, satuan=? WHERE product_id=?').run('Renamed kit', 'box', purchase);
  db.prepare('INSERT INTO order_status_histories(order_id,changed_by,status_baru,changed_at) VALUES(?,?,?,?)')
    .run(first.id, student.userId, 'CONFIRMED', schedule);
  const detail = service.getOrder(student, path);
  assert.deepEqual(detail.items, first.items);
  assert.deepEqual(detail.history.map(row => [row.status, row.changedAt]), [['PENDING', instant], ['CONFIRMED', schedule]]);

  db.prepare('UPDATE orders SET deleted_at=? WHERE order_id=?').run(instant, first.id);
  expectError(() => service.getOrder(student, path), 404, 'ORDER_NOT_FOUND');
  const visible = service.listOrders(student, { limit: '1' });
  assert.deepEqual(visible.items.map(row => row.id), [second.id]);
  assert.deepEqual(visible.pagination, { page: 1, limit: 1, totalItems: 1, totalPages: 1 });
  assert.deepEqual(service.listOrders(student, { page: '2', limit: '1' }).items, []);
});

test('C13 Marketplace snapshot and CP04 checkout share the expected SQLite transactions', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'event-supply-ci01-c-'));
  const path = join(directory, 'fixture.sqlite');
  const db = new DatabaseSync(path);
  let peer;
  t.after(() => {
    peer?.close();
    db.close();
    rmSync(path, { force: true });
    rmdirSync(directory);
  });
  db.exec('PRAGMA journal_mode=WAL');
  await migrateV2Fixture(db);
  peer = new DatabaseSync(path);
  peer.exec('PRAGMA busy_timeout=0');

  let onPublicClock;
  let onProcurementClock;
  const { purchase, marketplace: { marketplaceService }, service, student, draft, add, checkout } = setup(db, {
    clock() {
      onPublicClock?.();
      return new Date(instant);
    },
    now() {
      onProcurementClock?.();
      return Date.parse(instant);
    },
  });
  const list = draft();
  add(list, purchase, 2);
  const updateTier = peer.prepare('UPDATE price_tiers SET harga_satuan=? WHERE product_id=? AND min_qty=?');
  const updateProduct = peer.prepare('UPDATE products SET is_active=? WHERE product_id=?');
  const writePeer = createTransactionRunner(peer);
  onPublicClock = () => {
    assert.equal(db.isTransaction, true);
    assert.equal(isImmediateTransactionActive(db), false);
    writePeer(() => {
      updateProduct.run(0, purchase);
      updateTier.run(1250, purchase, 2);
    });
  };
  assert.equal(marketplaceService.estimatePrice(purchase, { qty: 2 }).data.unitPrice, 1000);
  onPublicClock = undefined;
  assert.equal(db.isTransaction, false);
  expectError(() => marketplaceService.estimatePrice(purchase, { qty: 2 }), 404, 'PRODUCT_NOT_FOUND');
  updateProduct.run(1, purchase);

  expectError(() => service.checkout(undefined, list, {}), 401, 'UNAUTHORIZED');
  expectError(() => service.checkout(actor(db, 'VENDOR'), list, {}), 403, 'FORBIDDEN');
  const revoked = actor(db);
  createSessionsRepository(peer).revokeSession(revoked.sessionId, instant);
  expectError(() => service.checkout(revoked, list, {}), 401, 'UNAUTHORIZED');

  let blockedWrites = 0;
  onProcurementClock = () => {
    assert.equal(db.isTransaction, true);
    assert.equal(isImmediateTransactionActive(db), true);
    assert.throws(() => updateTier.run(1500, purchase, 2), error => (error.errcode & 255) === 5);
    blockedWrites++;
  };
  const [order] = checkout(list).orders;
  assert.ok(blockedWrites >= 3); // CP04, checkout timestamp and the estimator.
  assert.deepEqual([order.items[0].unitPrice, order.totalIdr], [1250, 2500]);
  assert.equal(db.isTransaction, false);
  assert.equal(isImmediateTransactionActive(db), false);
  assert.equal(updateTier.run(1500, purchase, 2).changes, 1);
});

test('C14 public vendor HTTP response suppresses the actual stored address', async t => {
  const db = await openFresh(t);
  const { firstVendor, marketplace: { marketplaceRouter } } = setup(db);
  assert.equal(createVendorsRepository(db).findPublicById(firstVendor).address, 'Fixture private address');
  const server = createApp({ db, marketplaceRouter }).listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
    server.closeAllConnections();
  }));
  await once(server, 'listening');
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/vendors/${firstVendor}`, {
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual((await response.json()).data, {
    id: firstVendor, name: 'Fixture Supply', address: null, description: null, verificationStatus: 'VERIFIED',
  });
});
