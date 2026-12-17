import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

import { migrateDatabase } from '../database/migrate.mjs';
import { hashPassword } from '../database/password.mjs';
import { JENIS_DB, tambahKategori, tambahUser, tambahVendor } from '../repositories/katalog-fixture.mjs';
import { createProductsRepository } from '../repositories/products.mjs';
import { buatGuardTulis, tambahBooking } from '../repositories/inventory-fixture.mjs';
import { createInventoryRepository, InventoryDataError } from '../repositories/inventory.mjs';
import { createSessionsRepository } from '../repositories/sessions.mjs';
import { generateToken, hashToken } from '../utils/token.mjs';

const entry = fileURLToPath(new URL('../server.mjs', import.meta.url));
const approvals = 'marketplace,procurement,orderWorkflow,reviews,orderReporting,completionHistory,productPersistence,productPublication,productModeration,inventory,orderConfirmation';

async function start(t, path) {
  const child = spawn(process.execPath, [entry], {
    env: { PORT: '0', EVENT_SUPPLY_DB_PATH: path, EVENT_SUPPLY_APPROVALS: approvals },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  const exited = once(child, 'exit');
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exited;
  });
  const port = await new Promise((resolve, reject) => {
    let buffer = '';
    child.stdout.on('data', chunk => {
      buffer += chunk;
      const match = buffer.match(/127\.0\.0\.1:(\d+)/);
      if (match) resolve(Number(match[1]));
    });
    child.once('error', reject);
    child.once('exit', code => reject(new Error('Isolated server exited: ' + code)));
  });
  return async (method, route, credential, body) => {
    const response = await fetch(`http://127.0.0.1:${port}/api${route}`, {
      method, signal: AbortSignal.timeout(8000), headers: {
        ...(credential && { Authorization: `Bearer ${credential}` }),
        ...(body && { 'Content-Type': 'application/json' }),
      }, body: body ? JSON.stringify(body) : undefined,
    });
    const json = response.status === 204 ? null : await response.json();
    return { status: response.status, data: json?.data, headers: response.headers };
  };
}

test('schema v3 actual server: product, checkout, competing confirmations and review', { timeout: 25000 }, async t => {
  const folder = mkdtempSync(join(tmpdir(), 'es-package3-'));
  const file = join(folder, 'test.db');
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON');
  await migrateDatabase(db);
  const user = tambahUser(db);
  tambahVendor(db, { userId: user });
  const categoryId = tambahKategori(db);
  const password = 'Synthetic-Package3-review!';
  db.prepare('UPDATE users SET password_hash=? WHERE user_id=?').run(await hashPassword(password), user);
  const email = db.prepare('SELECT email FROM users WHERE user_id=?').get(user).email;
  function session(role) {
    const token = generateToken();
    createSessionsRepository(db).createSession({ userId: tambahUser(db, { role }), tokenHash: hashToken(token),
      purpose: 'LOGIN', expiresAt: '2099-01-01T00:00:00Z' });
    return token;
  }
  const student = session('STUDENT');
  const admin = session('ADMIN');
  // Cleanup runs after the child process hooks.
  const a = await start(t, file);
  const b = await start(t, file);
  t.after(() => {
    db.close();
    for (const suffix of ['', '-wal', '-shm']) rmSync(file + suffix, { force: true });
    rmdirSync(folder);
  });
  const login = await a('POST', '/auth/login', null, { email, password });
  assert.equal(login.status, 200);
  const vendor = login.data.token;
  assert.equal((await a('GET', '/vendor/profile', vendor)).status, 200);

  async function product(type, stock) {
    const created = await a('POST', '/vendor/products', vendor, {
      categoryId, name: type + ' fixture', unit: 'unit', transactionType: type, mechanism: 'TIERED', minOrder: 1,
      ...(stock === undefined ? {} : { stock }),
    });
    assert.equal(created.status, 201);
    assert.deepEqual([created.data.isPublished, created.data.moderationStatus], [false, 'UNLOCKED']);
    const id = created.data.id;
    const path = '/vendor/products/' + id;
    assert.equal((await a('PUT', path + '/price-tiers', vendor, { priceTiers: [{ minQty: 1, maxQty: null, unitPrice: 5 }] })).status, 200);
    assert.equal((await a('PATCH', path + '/publication', vendor, { isPublished: true })).status, 200);
    return id;
  }

  const purchase = await product('PURCHASE', 5);
  const rental = await product('RENTAL', 1);
  const service = await product('SERVICE');
  assert.equal((await a('PATCH', `/vendor/products/${purchase}/inventory`, vendor,
    { expectedStock: 5, stock: 4 })).status, 200);
  assert.equal((await a('PATCH', `/vendor/products/${purchase}/inventory`, vendor,
    { expectedStock: 5, stock: 4 })).status, 409);

  async function checkout(items) {
    const draft = await a('POST', '/procurement-lists', student, { eventName: 'Fixture' });
    assert.equal(draft.status, 201);
    const root = '/procurement-lists/' + draft.data.id;
    for (const item of items) assert.equal((await a('POST', root + '/items', student, item)).status, 201);
    const order = await a('POST', root + '/checkout', student, {});
    assert.equal(order.status, 201);
    assert.equal(order.data.orders.length, 1);
    return order.data.orders[0].id;
  }

  const first = await checkout([
    { productId: purchase, qty: 1, customSpecification: 'a' },
    { productId: purchase, qty: 2, customSpecification: 'b' },
    { productId: service, qty: 1, serviceScheduledAt: '2098-12-22T00:00:00Z' },
  ]);
  const second = await checkout([{ productId: purchase, qty: 3 }]);
  const stock = () => db.prepare('SELECT stok FROM products WHERE product_id=?').get(purchase).stok;
  assert.equal(stock(), 4);
  const status = (request, order, next) => request('PATCH', `/vendor/orders/${order}/status`, vendor, { status: next });
  const competing = await Promise.all([status(a, first, 'CONFIRMED'), status(b, second, 'CONFIRMED')]);
  assert.deepEqual(competing.map(result => result.status).sort(), [200, 409]);
  assert.equal(stock(), 1);
  const winner = competing[0].status === 200 ? first : second;
  assert.equal((await status(b, winner, 'CONFIRMED')).status, 409);
  const saved = (await a('GET', '/orders/' + winner, student)).data;
  assert.ok(saved.items.filter(item => item.transactionType === 'PURCHASE').every(item => item.stockState === 'DEDUCTED'));
  assert.ok(db.prepare('SELECT confirmed_at FROM orders WHERE order_id=?').get(winner).confirmed_at);
  const failure = await checkout([{ productId: purchase, qty: 1 }]);
  db.exec("CREATE TRIGGER fixture_fail_history BEFORE INSERT ON order_status_histories WHEN NEW.status_baru='CONFIRMED' BEGIN SELECT RAISE(ABORT, 'fixture'); END");
  const auditBefore = db.prepare('SELECT COUNT(*) AS count FROM activity_logs').get().count;
  assert.equal((await status(a, failure, 'CONFIRMED')).status, 500);
  assert.equal(stock(), 1);
  const rolledBack = (await a('GET', '/orders/' + failure, student)).data;
  assert.equal(rolledBack.status, 'PENDING');
  assert.equal(rolledBack.items[0].stockState, 'NOT_APPLIED');
  assert.equal(rolledBack.history.length, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM activity_logs').get().count, auditBefore);
  db.exec('DROP TRIGGER fixture_fail_history');
  assert.equal((await status(a, winner, 'PROCESSING')).status, 200);
  assert.equal((await status(a, winner, 'COMPLETED')).status, 200);
  const reviewRoute = `/orders/${winner}/review`;
  const reviews = await Promise.all([a('POST', reviewRoute, student, { rating: 4 }),
    b('POST', reviewRoute, student, { rating: 5 })]);
  assert.deepEqual(reviews.map(result => result.status).sort(), [201, 409]);
  assert.equal((await a('GET', '/vendor/reviews', vendor)).data.reviewCount, 1);

  const booking = { productId: rental, qty: 1, rentalStartDate: '2098-12-20', rentalEndDate: '2098-12-21' };
  const left = await checkout([booking]);
  const right = await checkout([booking]);
  const rentalRace = await Promise.all([status(a, left, 'CONFIRMED'), status(b, right, 'CONFIRMED')]);
  assert.deepEqual(rentalRace.map(result => result.status).sort(), [200, 409]);
  assert.equal((await a('PATCH', `/vendor/products/${rental}`, vendor, { stock: 0, expectedCapacity: 1 })).status, 409);
  const adjacent = await checkout([{ ...booking, rentalStartDate: '2098-12-21', rentalEndDate: '2098-12-22' }]);
  assert.equal((await status(a, adjacent, 'CONFIRMED')).status, 200);
  const unusedRental = await product('RENTAL', 1);
  const capacityOrder = await checkout([{ ...booking, productId: unusedRental }]);
  const capacityRace = await Promise.all([status(a, capacityOrder, 'CONFIRMED'),
    b('PATCH', `/vendor/products/${unusedRental}`, vendor, { expectedCapacity: 1, stock: 0 })]);
  assert.deepEqual(capacityRace.map(result => result.status).sort(), [200, 409]);
  const adjustRace = await checkout([{ productId: purchase, qty: 1 }]);
  const stockRace = await Promise.all([status(a, adjustRace, 'CONFIRMED'),
    b('PATCH', `/vendor/products/${purchase}/inventory`, vendor, { expectedStock: 1, stock: 0 })]);
  assert.deepEqual(stockRace.map(result => result.status).sort(), [200, 409]);
  assert.equal(stock(), 0);
  assert.equal((await a('GET', '/vendor/dashboard/overview', vendor)).data.completed.count, 1);
  const moderation = `/admin/products/${purchase}/moderation`;
  assert.equal((await a('PATCH', moderation, admin, { locked: true })).status, 200);
  assert.equal((await a('GET', '/products/' + purchase)).status, 404);
  assert.equal((await a('PATCH', moderation, admin, { locked: false })).data.isPublished, false);
  assert.equal(stock(), 0);
});

for (const [label, open] of JENIS_DB) {
  test(`CP09 v3 unit validation hides every repository path on ${label}`, async t => {
    const db = await open(t);
    const vendorId = tambahVendor(db);
    const categoryId = tambahKategori(db);
    const id = db.prepare(`INSERT INTO products(vendor_id,category_id,nama,satuan,mekanisme,jenis,
      transaction_type,stok,moderation_status,is_active) VALUES(?,?,'Fixture','pc','RFQ','GOODS','PURCHASE',0,'UNLOCKED',1)`)
      .run(vendorId, categoryId).lastInsertRowid;
    const repo = createProductsRepository(db);
    assert.equal(repo.listPublic().totalItems, 1);
    assert.equal(repo.findPublicById(id).stock, 0);
    db.prepare("UPDATE products SET satuan=' ' WHERE product_id=?").run(id);
    assert.equal(repo.listPublic().totalItems, 0);
    assert.equal(repo.findPublicById(id), null);
    assert.deepEqual(repo.listPriceTiers(id), []);
    assert.deepEqual(repo.findMatchingPriceTiers(id, 1), []);
  });

  test(`DB-02 on v3 rejects actual historical year 0000 on ${label}`, async t => {
    const db = await open(t);
    const vendorId = tambahVendor(db);
    const categoryId = tambahKategori(db);
    const productId = db.prepare(`INSERT INTO products(vendor_id,category_id,nama,satuan,mekanisme,jenis,
      transaction_type,rental_price_unit,stok,moderation_status,is_active)
      VALUES(?,?,'Fixture','pc','RFQ','GOODS','RENTAL','DAY',10,'UNLOCKED',1)`).run(vendorId, categoryId).lastInsertRowid;
    const scope = { vendorId, productId };
    const booking = tambahBooking(db, { ...scope, mulai: '0000-12-31', akhir: '2098-12-22', qty: 8 });
    assert.equal(db.prepare('SELECT rental_start_date FROM order_items WHERE order_item_id=?')
      .get(booking.itemId).rental_start_date, '0000-12-31');
    const tx = buatGuardTulis(db);
    const inventory = createInventoryRepository(db, { assertWriteTransaction: tx.guard });
    const product = db.prepare('SELECT stok, updated_at FROM products WHERE product_id=?');
    const before = product.get(productId);
    assert.throws(() => tx.tulis(() => inventory.changeRentalCapacity({
      ...scope, expectedCapacity: 10, newCapacity: 9, asOfDate: '2098-12-20',
    })), InventoryDataError);
    assert.deepEqual(product.get(productId), before);
  });
}
