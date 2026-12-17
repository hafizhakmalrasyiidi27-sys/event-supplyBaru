import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { createApplicationRuntime } from '../runtime/application-runtime.mjs';
import { createDashboardService } from '../services/dashboard.service.mjs';
import { createReviewService } from '../services/review.service.mjs';

import { createApp } from '../app.mjs';
import { createTransactionRunner } from '../database/transaction.mjs';
import { createAuthMiddleware } from '../middleware/auth.mjs';
import { JENIS_DB_V2 as JENIS_DB, tambahKategori, tambahProduk, tambahUser, tambahVendor } from '../repositories/katalog-fixture.mjs';
import { createSessionsRepository } from '../repositories/sessions.mjs';
import { createStudentOrdersRepository } from '../repositories/student-orders.mjs';
import { createManagementRuntime } from '../runtime/management-runtime.mjs';
import { createProcurementRouter } from '../routes/procurement.routes.mjs';
import { createOrderWorkflowService } from '../services/order-workflow.service.mjs';
import { createProcurementService } from '../services/procurement.service.mjs';
import { generateToken, hashToken } from '../utils/token.mjs';

const at = '2026-12-18T07:00:00.000Z';
const now = () => Date.parse(at);
const expiry = '2026-12-19T00:00:00Z';
const empty = {};
const check = (fn, status) => assert.throws(fn, { status });

async function setup(t, state = 'WAITING_QUOTE', open = JENIS_DB[0][1], rentalDates = null) {
  const db = await open(t);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 2);
  const sessions = createSessionsRepository(db);
  function actor(role) {
    const userId = tambahUser(db, { role });
    const credential = generateToken();
    const sessionId = sessions.createSession({ userId, tokenHash: hashToken(credential), purpose: 'LOGIN', expiresAt: expiry });
    return { userId, role, sessionId, credential };
  }
  const vendor = actor('VENDOR');
  const student = actor('STUDENT');
  const admin = actor('ADMIN');
  const peer = actor('VENDOR');
  const otherStudent = actor('STUDENT');
  const vendorId = tambahVendor(db, { userId: vendor.userId });
  tambahVendor(db, { userId: peer.userId });
  const categoryId = tambahKategori(db);
  const productId = tambahProduk(db, { vendorId, categoryId, tipe: 'PURCHASE', stok: 20 });
  const rental = rentalDates ? tambahProduk(db, { vendorId, categoryId, tipe: 'RENTAL' }) : null;
  const listId = db.prepare("INSERT INTO procurement_lists(user_id,nama_event,status) VALUES (?,'Fixture','SUBMITTED')")
    .run(student.userId).lastInsertRowid;
  const orders = createStudentOrdersRepository(db);
  const run = createTransactionRunner(db);
  const order = run(() => {
    const waiting = state === 'WAITING_QUOTE';
    const id = orders.insertOrder({ listId, vendorId, code: 'Fixture', status: state,
      totalIdr: waiting ? null : 15, neededDate: null, createdAt: at });
    orders.insertHistory(id, state === 'CONFIRMED' ? vendor.userId : student.userId, state, at);
    if (state === 'CONFIRMED') db.prepare('UPDATE orders SET confirmed_at=? WHERE order_id=?').run(at, id);
    const snapshot = { productId, productName: 'Snapshot', unit: 'unit', mechanism: 'TIERED', transactionType: 'PURCHASE',
      qty: 1, customSpecification: null, unitPrice: 15, subtotal: 15, rentalStartDate: null,
      rentalEndDate: null, rentalDays: null, rentalPriceUnit: null, serviceScheduledAt: null,
      stockState: state === 'CONFIRMED' ? 'DEDUCTED' : 'NOT_APPLIED' };
    orders.insertItem(id, snapshot);
    return { id, items: waiting ? [1, 2].map(qty => {
      const configuration = rental && qty === 1 ? {
        ...rentalDates, productId: rental, transactionType: 'RENTAL', rentalPriceUnit: 'DAY', stockState: null,
      } : {};
      return orders.insertItem(id, { ...snapshot, ...configuration, qty, mechanism: 'RFQ', unitPrice: null, subtotal: null });
    }) : [] };
  });
  const params = { orderId: String(order.id) };
  const service = createOrderWorkflowService({ db, now });
  const offer = (orderItemId, unitPrice = 25, expiresAt = expiry) => service.offer(vendor, params, { orderItemId, unitPrice, expiresAt }, empty);
  const accept = quotationId => service.accept(student, params, { quotationId }, empty);
  const stock = () => db.prepare('SELECT stok FROM products WHERE product_id=?').get(productId).stok;
  return { db, sessions, service, vendor, student, admin, peer, otherStudent, vendorId, params, order, offer, accept, stock };
}

for (const [label, open] of JENIS_DB) {
  test(`RFQ replacement, partial and final acceptance preserve tier prices on ${label}`, async t => {
    const { db, order, offer, accept, stock } = await setup(t, 'WAITING_QUOTE', open);
    const [a, b] = order.items;
    const stale = offer(a);
    const current = offer(a, 30);
    check(() => accept(stale.id), 409);
    const partial = accept(current.id);
    assert.equal(partial.status, 'WAITING_QUOTE');
    assert.equal(partial.totalIdr, null);
    check(() => accept(current.id), 409);
    const final = accept(offer(b, 40).id);
    assert.equal(final.status, 'PENDING');
    assert.equal(final.totalIdr, 125);
    assert.deepEqual(final.items.map(item => item.subtotal), [15, 30, 80]);
    assert.deepEqual(final.history.map(row => row.status), ['WAITING_QUOTE', 'PENDING']);
    assert.equal(stock(), 20);
    assert.equal(db.prepare("SELECT count(*) AS n FROM activity_logs WHERE action='QUOTATION_ACCEPTED'").get().n, 2);
  });
}

test('overflow, stale session and audit failure preserve order and quote state', async t => {
  const { db, sessions, service, order, vendor, params, offer, accept } = await setup(t);
  const [a, b] = order.items;
  check(() => offer(b, Number.MAX_SAFE_INTEGER), 409);
  check(() => offer(a, 20, at), 400);
  const overflow = offer(a, Number.MAX_SAFE_INTEGER);
  check(() => accept(overflow.id), 409);
  const quote = offer(a);
  db.exec("CREATE TEMP TRIGGER reject_audit BEFORE INSERT ON activity_logs BEGIN SELECT RAISE(IGNORE); END");
  check(() => accept(quote.id), 500);
  db.exec('DROP TRIGGER reject_audit');
  assert.equal(accept(quote.id).status, 'WAITING_QUOTE');
  sessions.revokeSession(vendor.sessionId, at);
  check(() => service.offer(vendor, params, { orderItemId: b, unitPrice: 3, expiresAt: expiry }, empty), 401);
});

test('fulfillment and cancellation enforce ownership, verification and pre-confirmation limits', async t => {
  const { db, service, vendor, peer, student, admin, vendorId, params, stock } = await setup(t, 'CONFIRMED');
  const move = (actor, status) => service.transition(actor, actor.role, params, { status }, empty);
  check(() => move(peer, 'PROCESSING'), 404);
  check(() => service.transition(admin, 'VENDOR', params, { status: 'PROCESSING' }, empty), 403);
  check(() => move(student, 'CANCELLED'), 409);
  db.prepare("UPDATE vendors SET status_verifikasi='SUSPENDED' WHERE vendor_id=?").run(vendorId);
  check(() => move(vendor, 'PROCESSING'), 409);
  db.prepare("UPDATE vendors SET status_verifikasi='VERIFIED' WHERE vendor_id=?").run(vendorId);
  assert.equal(move(vendor, 'PROCESSING').status, 'PROCESSING');
  check(() => move(vendor, 'PROCESSING'), 409);
  const completed = move(vendor, 'COMPLETED');
  assert.deepEqual(completed.history.map(row => row.status), ['CONFIRMED', 'PROCESSING', 'COMPLETED']);
  assert.equal(db.prepare('SELECT completed_at FROM orders').get().completed_at, at);
  assert.equal(stock(), 20);
});

test('available terminal transitions reject previously consumed state and confirmation is reserved', async t => {
  for (const [initial, role, wanted] of [
    ['WAITING_QUOTE', 'student', 'CANCELLED'], ['PENDING', 'student', 'CANCELLED'], ['PENDING', 'vendor', 'REJECTED'],
  ]) {
    const f = await setup(t, initial);
    const actor = f[role];
    const move = status => f.service.transition(actor, actor.role, f.params, { status }, empty);
    check(() => move('CONFIRMED'), 409);
    assert.equal(move(wanted).status, wanted);
    check(() => move(wanted), 409);
    assert.equal(f.stock(), 20);
  }
});

test('isolated HTTP routes compose existing student tracking with role-scoped management and quote actions', async t => {
  const f = await setup(t);
  const authenticate = createAuthMiddleware({ sessionRepository: f.sessions, now });
  const { managementRouter } = createManagementRuntime({ db: f.db, authenticate, now, approvals: { orderWorkflow: true } });
  managementRouter.use(createProcurementRouter({
    service: createProcurementService({ db: f.db, now }), authenticate, orderWorkflow: f.service,
  }));
  const server = createApp({ db: f.db, managementRouter }).listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  async function request(path, actor, method = 'GET', body) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
      method, headers: { ...(actor && { Authorization: `Bearer ${actor.credential}` }), 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, data: (await response.json()).data };
  }
  const order = `/orders/${f.order.id}`;
  assert.equal((await request('/admin/orders')).status, 401);
  assert.equal((await request('/admin/orders', f.vendor)).status, 403);
  assert.equal((await request('/admin' + order, f.admin)).status, 200);
  assert.equal((await request('/admin' + order + '/status', f.admin, 'PATCH', { status: 'REJECTED' })).status, 404);
  assert.equal((await request('/vendor' + order, f.peer)).status, 404);
  assert.equal((await request('/vendor/orders?limit=1', f.vendor)).data.pagination.totalItems, 1);
  assert.equal((await request(order, f.otherStudent)).status, 404);
  assert.equal((await request(order, f.student)).data.status, 'WAITING_QUOTE');
  const quote = await request('/vendor' + order + '/quotations', f.vendor, 'POST',
    { orderItemId: f.order.items[0], unitPrice: 10, expiresAt: expiry });
  assert.equal(quote.status, 201);
  assert.equal((await request(order + '/quotations', f.student)).data[0].id, quote.data.id);
  const race = await Promise.all([1, 2].map(() =>
    request(order + '/quotations/accept', f.student, 'POST', { quotationId: quote.data.id })));
  assert.deepEqual(race.map(result => result.status).sort(), [200, 409]);
  f.db.prepare('UPDATE orders SET deleted_at=?').run(at);
  assert.equal((await request('/admin' + order, f.admin)).status, 404);
  assert.equal((await request('/vendor' + order, f.vendor)).status, 404);
  assert.equal((await request(order, f.student)).status, 404);
});

test('Package 2 checks the live vendor account and store and permits replacement after rejection', async t => {
  const f = await setup(t);
  const [item] = f.order.items;
  const offered = f.offer(item);
  f.db.prepare("UPDATE users SET status_akun='SUSPENDED' WHERE user_id=?").run(f.vendor.userId);
  check(() => f.accept(offered.id), 409);
  check(() => f.offer(item), 401);
  f.db.prepare("UPDATE users SET status_akun='ACTIVE', role='STUDENT' WHERE user_id=?").run(f.vendor.userId);
  check(() => f.accept(offered.id), 409);
  f.db.prepare("UPDATE users SET role='VENDOR' WHERE user_id=?").run(f.vendor.userId);
  f.db.prepare("UPDATE vendors SET status_verifikasi='SUSPENDED' WHERE vendor_id=?").run(f.vendorId);
  check(() => f.offer(item), 409);
  check(() => f.accept(offered.id), 409);
  assert.equal(f.service.detail(f.vendor, 'VENDOR', f.params, {}).status, 'WAITING_QUOTE');
  const reject = () => f.service.reject(f.student, f.params, { quotationId: offered.id }, {});
  assert.equal(reject().status, 'REJECTED');
  check(reject, 409);
  check(() => f.accept(offered.id), 409);
  f.db.prepare("UPDATE vendors SET status_verifikasi='VERIFIED' WHERE vendor_id=?").run(f.vendorId);
  const next = f.offer(item);
  assert.equal(f.accept(next.id).totalIdr, null);
  check(() => f.offer(item), 409);
  const pending = await setup(t, 'PENDING');
  pending.db.prepare("UPDATE vendors SET status_verifikasi='SUSPENDED'").run();
  check(() => pending.service.transition(pending.vendor, 'VENDOR', pending.params, { status: 'REJECTED' }, {}), 409);
});

test('Package 2 rejects corrupt financial and rental snapshots before writing', async t => {
  const f = await setup(t);
  const quote = f.offer(f.order.items[0]);
  const tiered = f.db.prepare("SELECT order_item_id AS id FROM order_items WHERE mekanisme_snapshot='TIERED'").get().id;
  f.db.prepare('UPDATE order_items SET subtotal=16 WHERE order_item_id=?').run(tiered);
  check(() => f.accept(quote.id), 500);
  f.db.prepare('UPDATE order_items SET subtotal=15 WHERE order_item_id=?').run(tiered);
  assert.equal(f.db.prepare('SELECT status FROM quotations WHERE quotation_id=?').get(quote.id).status, 'OFFERED');
  assert.equal(f.stock(), 20);
  const unpriced = await setup(t);
  unpriced.db.prepare("UPDATE orders SET status='CONFIRMED'").run();
  check(() => unpriced.service.transition(unpriced.vendor, 'VENDOR', unpriced.params, { status: 'PROCESSING' }, {}), 500);
  f.db.prepare('UPDATE quotations SET berlaku_sampai=? WHERE quotation_id=?').run(at, quote.id);
  check(() => f.accept(quote.id), 409);
  for (const rentalDates of [
    { rentalStartDate: '0000-01-01', rentalEndDate: '0000-01-03', rentalDays: 2 },
    { rentalStartDate: '2026-12-20', rentalEndDate: '2026-12-22', rentalDays: 2 },
  ]) {
    const rented = await setup(t, 'WAITING_QUOTE', JENIS_DB[0][1], rentalDates);
    const itemId = rented.order.items[0];
    if (rentalDates.rentalStartDate.startsWith('0000')) {
      check(() => rented.offer(itemId), 500);
    } else {
      const offered = rented.offer(itemId, 25);
      rented.db.exec('PRAGMA ignore_check_constraints=ON');
      rented.db.prepare('UPDATE order_items SET rental_days=3 WHERE order_item_id=?').run(itemId);
      rented.db.exec('PRAGMA ignore_check_constraints=OFF');
      check(() => rented.accept(offered.id), 500);
      rented.db.prepare('UPDATE order_items SET rental_days=2 WHERE order_item_id=?').run(itemId);
      assert.equal(rented.accept(offered.id).items.find(item => item.id === itemId).subtotal, 50);
    }
  }
});

test('Package 2 counts RFQ awaiting a vendor offer without treating pending amounts as GMV', async t => {
  const f = await setup(t);
  const dashboard = createDashboardService({ db: f.db, now, capabilities: {
    ordersApproved: true, completionHistoryApproved: true, rfqWorkflowApproved: true,
  } });
  const overview = () => dashboard.getVendorOverview(f.vendor);
  assert.equal(overview().rfqRequiringAction, 1);
  assert.deepEqual(overview().completed, { count: 0, gmvIdr: 0, aovIdr: null });
  assert.equal(dashboard.getVendorOverview(f.peer).rfqRequiringAction, 0);
  for (const item of f.order.items) f.offer(item);
  assert.equal(overview().rfqRequiringAction, 0);
  f.db.prepare('UPDATE quotations SET berlaku_sampai=?').run(at);
  assert.equal(overview().rfqRequiringAction, 1);
  const reviews = createReviewService({ db: f.db, now });
  check(() => reviews.create(f.student, f.params, {}, { rating: 5 }), 409);
});

test('Package 2 composed HTTP runtime exposes gated workflow, reviews, dashboards and existing AV39', async t => {
  const f = await setup(t, 'COMPLETED');
  const health = await createApplicationRuntime({ db: f.db, now });
  assert.equal(typeof health.listen, 'function');
  const app = await createApplicationRuntime({
    db: f.db, now, approvals: {
      marketplace: true, procurement: true, orderWorkflow: true, reviews: true, orderReporting: true,
      completionHistory: true, vendorVerification: true,
    }, av39Environment: { AV39_ETAG_KEY: randomBytes(32).toString('base64url'), AV39_ETAG_EPOCH: 'fixture-package-two' },
  });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  const request = async (path, actor, method = 'GET', body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
      method, headers: { ...(actor && { Authorization: `Bearer ${actor.credential}` }), 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, headers: res.headers, json: res.status === 204 ? null : await res.json() };
  };
  const order = `/orders/${f.order.id}`;
  const review = order + '/review';
  assert.equal((await request('/products')).status, 200);
  const draft = await request('/procurement-lists', f.student, 'POST', { eventName: 'Delete fixture' });
  assert.equal(draft.status, 201);
  const products = f.db.prepare("SELECT product_id AS id FROM products WHERE transaction_type='PURCHASE'").all();
  f.db.prepare('INSERT INTO price_tiers(product_id,min_qty,harga_satuan) VALUES(?,1,15)').run(products[0].id);
  const itemPath = `/procurement-lists/${draft.json.data.id}/items`;
  const added = await request(itemPath, f.student, 'POST', { productId: products[0].id, qty: 1 });
  assert.equal(added.status, 201);
  const removed = await request(`${itemPath}/${added.json.data.item.id}`, f.student, 'DELETE');
  assert.deepEqual([removed.status, removed.json], [204, null]);
  assert.equal((await request(order, f.student)).status, 200);
  assert.equal((await request(review)).status, 401);
  assert.equal((await request(review, f.otherStudent, 'POST', { rating: 5 })).status, 404);
  assert.equal((await request(review, f.student, 'POST', { rating: 6 })).status, 400);
  const empty = await request('/vendor/reviews', f.vendor);
  assert.deepEqual([empty.json.data.reviewCount, empty.json.data.averageRating], [0, null]);
  f.db.exec("CREATE TEMP TRIGGER reject_review_audit BEFORE INSERT ON activity_logs BEGIN SELECT RAISE(IGNORE); END");
  assert.equal((await request(review, f.student, 'POST', { rating: 5 })).status, 500);
  f.db.exec('DROP TRIGGER reject_review_audit');
  const race = await Promise.all([1, 2].map(() => request(review, f.student, 'POST', { rating: 5, comment: 'Good' })));
  assert.deepEqual(race.map(r => r.status).sort(), [201, 409]);
  assert.equal((await request(review, f.student)).json.data.rating, 5);
  const list = await request('/vendor/reviews', f.vendor);
  assert.equal(list.headers.get('cache-control'), 'no-store');
  assert.deepEqual([list.json.data.reviewCount, list.json.data.averageRating], [1, 5]);
  assert.equal((await request('/vendor/reviews', f.peer)).json.data.reviewCount, 0);
  const overview = (await request('/vendor/dashboard/overview', f.vendor)).json.data;
  assert.deepEqual(overview.completed, { count: 1, gmvIdr: 15, aovIdr: 15 });
  assert.equal(overview.rfqRequiringAction, 0);
  assert.equal(overview.products.marketplaceVisible, null);
  const adminDetail = await request('/admin/vendors/' + f.vendorId, f.admin);
  assert.match(adminDetail.headers.get('etag'), /^"/);
  assert.equal((await request('/vendor' + order + '/status', f.vendor, 'PATCH', { status: 'CONFIRMED' })).status, 409);
  f.db.prepare('UPDATE orders SET deleted_at=? WHERE order_id=?').run(at, f.order.id);
  assert.equal((await request(review, f.student)).status, 404);
  assert.equal((await request('/vendor/reviews', f.vendor)).json.data.reviewCount, 0);
});
