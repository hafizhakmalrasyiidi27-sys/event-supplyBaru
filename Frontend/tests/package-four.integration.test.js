import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createProductApiAdapter } from '../src/features/dashboard-shared/products/cp10ApiAdapter.js';
import { createOverviewApiAdapter } from '../src/features/dashboard-shared/reporting/b05ApiAdapter.js';
import { migrateDatabase } from '../../backend/database/migrate.mjs';

const backend = fileURLToPath(new URL('../../backend/', import.meta.url));
const approvals = 'marketplace,procurement,orderWorkflow,reviews,orderReporting,completionHistory,vendorVerification,productPersistence,productPublication,productModeration,inventory,orderConfirmation';
const newPassword = () => randomBytes(24).toString('base64url');

test('Package 4 contracts through real localhost HTTP and isolated SQLite v3', { timeout: 60000 }, async t => {
  const folder = await mkdtemp(join(await realpath(tmpdir()), 'event-supply-p4-'));
  const path = join(folder, 'demo.sqlite');
  const db = new DatabaseSync(path);
  const schema = await migrateDatabase(db);
  assert.equal(schema.ke, 3);
  const { lastInsertRowid: categoryId } = db.prepare('INSERT INTO categories (nama) VALUES (?)').run('Perlengkapan kampus');
  db.close();
  const adminEmail = 'admin@campus-demo.example';
  const adminPassword = newPassword();
  const env = {
    PORT: '0', EVENT_SUPPLY_DB_PATH: path, EVENT_SUPPLY_APPROVALS: approvals,
    AV39_ETAG_KEY: randomBytes(32).toString('base64url'), AV39_ETAG_EPOCH: randomBytes(16).toString('hex'),
  };
  const provision = () => spawnSync(process.execPath, [
    join(backend, 'database', 'provision-demo-admin.mjs'), '--disposable-demo', adminEmail,
  ], { env, input: adminPassword, encoding: 'utf8', windowsHide: true });
  const first = provision();
  assert.equal(first.status, 0, first.stderr);
  assert.equal(provision().status, 1, 'provisioning refuses existing accounts');
  const child = spawn(process.execPath, [join(backend, 'server.mjs')], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const exited = once(child, 'exit');
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exited;
    await rm(folder, { recursive: true, force: true });
  });
  const port = await new Promise((resolve, reject) => {
    let output = '';
    child.stdout.on('data', part => {
      output += part;
      const match = output.match(/127\.0\.0\.1:(\d+)/);
      if (match) resolve(match[1]);
    });
    child.once('exit', () => reject(Error('Demo API did not start')));
    child.once('error', reject);
  });

  async function request(method, endpoint, token, body, headers = {}, expected = 200) {
    const response = await fetch(`http://127.0.0.1:${port}/api${endpoint}`, {
      method, signal: AbortSignal.timeout(8000),
      headers: { ...headers, ...(token && { Authorization: `Bearer ${token}` }),
        ...(body !== undefined && { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = response.status === 204 ? null : await response.json();
    assert.equal(response.status, expected, `${method} ${endpoint}: ${json?.code ?? 'unexpected status'}`);
    return { data: json?.data, status: response.status, headers: response.headers, code: json?.code };
  }
  const login = async (email, password) => (await request('POST', '/auth/login', null, { email, password })).data.token;
  const register = async (role, index) => {
    const email = `${role.toLowerCase()}-${index}@campus-demo.example`;
    const password = newPassword();
    await request('POST', '/auth/register', null, { name: `Demo ${role} ${index}`, email, password, role }, {}, 201);
    return login(email, password);
  };
  await request('GET', '/health');
  await request('POST', '/auth/register', null,
    { name: 'Blocked admin', email: 'blocked@campus-demo.example', password: newPassword(), role: 'ADMIN' }, {}, 400);
  const admin = await login(adminEmail, adminPassword);
  const student = await register('STUDENT', 1);
  const vendorA = await register('VENDOR', 1);
  const vendorB = await register('VENDOR', 2);
  await request('GET', '/admin/users', student, undefined, {}, 403);
  assert.equal((await request('GET', '/auth/me', student)).data.role, 'STUDENT');

  const stores = new Map();
  for (const [index, vendor] of [vendorA, vendorB].entries()) {
    await request('GET', '/vendor/profile', vendor, undefined, {}, 404);
    const profile = (await request('POST', '/vendor/profile', vendor,
      { name: `Fictional Campus Vendor ${index + 1}`, address: 'Demo campus', verificationEvidence: 'Fictional campus registration' }, {}, 201)).data;
    stores.set(vendor, profile.id);
    const base = `/admin/vendors/${profile.id}`;
    const detail = await request('GET', base, admin, undefined, { Origin: 'http://localhost:5173' });
    assert.match(detail.headers.get('access-control-expose-headers'), /ETag/i);
    const etag = detail.headers.get('etag');
    assert.match(etag, /^"[^"]+"$/);
    const body = { verificationStatus: 'VERIFIED' };
    await request('PATCH', base + '/verification', admin, body, {}, 428);
    await request('PATCH', base + '/verification', admin, body, { 'If-Match': etag });
    await request('PATCH', base + '/verification', admin, { verificationStatus: 'SUSPENDED' }, { 'If-Match': etag }, 412);
    assert.equal((await request('GET', '/vendor/profile', vendor)).data.verificationStatus, 'VERIFIED');
  }

  const transport = token => (endpoint, { method, body }) =>
    request(method, endpoint, token, body, {}, method === 'POST' ? 201 : 200);
  const products = token => createProductApiAdapter({
    role: 'VENDOR', mode: 'API', transport: transport(token), runtimeReady: true, productPersistenceReady: true,
    inventoryMutationReady: true, marketplaceVisibilityReady: true, productPublicationReady: true,
  });
  async function product(vendor, name, transactionType, mechanism, stock) {
    const adapter = products(vendor);
    let draft = await adapter.create({ name, categoryId, unit: 'unit', minOrder: 1, transactionType, mechanism, ...(stock === undefined ? {} : { stock }) });
    assert.equal(draft.isPublished, false);
    if (mechanism === 'TIERED') draft = await adapter.replaceTiers(draft, [{ minQty: 1, maxQty: null, unitPrice: 20000 }]);
    return adapter.publication(draft.id, true);
  }
  const purchase = await product(vendorA, 'Seminar Kit', 'PURCHASE', 'TIERED', 12);
  const rental = await product(vendorB, 'Sound System', 'RENTAL', 'TIERED', 4);
  const service = await product(vendorA, 'Event Documentation', 'SERVICE', 'RFQ');
  for (const [vendor, name] of [[vendorB, 'Event Merchandise'], [vendorA, 'Snack Box']]) {
    await product(vendor, name, 'PURCHASE', 'TIERED', 15);
  }
  await product(vendorB, 'Event Tent', 'RENTAL', 'TIERED', 4);
  assert.equal((await products(vendorA).adjustStock(purchase, 10)).stock, 10);
  assert.equal((await products(vendorB).adjustStock(rental, 3)).stock, 3);
  assert.equal((await request('GET', '/products')).data.items.length, 6);
  assert.equal((await request('GET', `/vendors/${stores.get(vendorA)}`)).data.address, null);
  assert.equal((await request('GET', `/products/${rental.id}/price-estimate?qty=2&rentalStartDate=2098-10-05&rentalEndDate=2098-10-07`)).data.subtotal, 80000);

  const pathFor = id => `/orders/${id}`;
  const draft = (await request('POST', '/procurement-lists', student,
    { eventName: 'Seminar Kampus', organization: null, location: null, eventDate: null, budgetIdr: null }, {}, 201)).data;
  const list = `/procurement-lists/${draft.id}`;
  for (const input of [
    { productId: purchase.id, qty: 2 }, { productId: rental.id, qty: 2, rentalStartDate: '2098-10-05', rentalEndDate: '2098-10-07' },
    { productId: service.id, qty: 1, serviceScheduledAt: '2098-10-05T03:00:00.000Z' },
  ]) await request('POST', list + '/items', student, input, {}, 201);
  const checkout = (await request('POST', list + '/checkout', student, {}, {}, 201)).data;
  assert.equal(checkout.orders.length, 2);
  assert.equal((await products(vendorA).detail(purchase.id)).stock, 10);
  const waiting = checkout.orders.find(order => order.status === 'WAITING_QUOTE');
  const vendorOrder = '/vendor' + pathFor(waiting.id);
  assert.equal(waiting.items.find(item => item.productId === purchase.id).subtotal, 40000);
  const orderItemId = waiting.items.find(item => item.productId === service.id).id;
  const expiresAt = new Date(Date.now() + 86400000).toISOString();
  const quote = async () => (await request('POST', vendorOrder + '/quotations', vendorA,
    { orderItemId, unitPrice: 75000, expiresAt }, {}, 201)).data;
  const rejected = await quote();
  await request('POST', pathFor(waiting.id) + '/quotations/reject', student, { quotationId: rejected.id });
  const accepted = await quote();
  const final = (await request('POST', pathFor(waiting.id) + '/quotations/accept', student, { quotationId: accepted.id })).data;
  assert.equal(final.totalIdr, 115000);
  assert.equal(final.status, 'PENDING');
  assert.equal((await request('GET', vendorOrder, vendorB, undefined, {}, 404)).code, 'ORDER_NOT_FOUND');

  for (const status of ['CONFIRMED', 'PROCESSING', 'COMPLETED']) {
    const updated = (await request('PATCH', vendorOrder + '/status', vendorA, { status })).data;
    assert.equal(updated.history.at(-1).status, status);
    if (status === 'CONFIRMED') await request('PATCH', vendorOrder + '/status', vendorA, { status }, {}, 409);
  }
  assert.equal((await products(vendorA).detail(purchase.id)).stock, 8);
  assert.equal((await request('GET', '/admin' + pathFor(waiting.id), admin)).data.status, 'COMPLETED');
  assert.equal((await request('GET', pathFor(waiting.id), student)).data.status, 'COMPLETED');
  const review = { rating: 5, comment: 'Cocok untuk seminar kampus.' };
  await request('POST', pathFor(waiting.id) + '/review', student, review, {}, 201);
  await request('POST', pathFor(waiting.id) + '/review', student, review, {}, 409);
  assert.equal((await request('GET', '/vendor/reviews', vendorA)).data.averageRating, 5);

  const report = (role, token) => createOverviewApiAdapter({ role, mode: 'API', runtimeReady: true, transport: transport(token) });
  assert.equal((await report('ADMIN', admin).overview()).accounts.total, 4);
  const overview = await report('VENDOR', vendorA).overview();
  assert.equal(overview.completed.gmvIdr, 115000);
  assert.equal(overview.rfqRequiringAction, 0);
  const { fromDate, toDate } = { fromDate: '2001-01-01', toDate: '2001-01-02' };
  assert.equal((await report('VENDOR', vendorA).overview({ fromDate, toDate })).completed.count, 0);

  const moderation = `/admin/products/${purchase.id}/moderation`;
  await request('PATCH', moderation, admin, { locked: true });
  await request('GET', `/products/${purchase.id}`, null, undefined, {}, 404);
  await request('PATCH', moderation, admin, { locked: false });
  await request('GET', `/products/${purchase.id}`, null, undefined, {}, 404);
  await products(vendorA).publication(purchase.id, true);
  await request('GET', `/products/${purchase.id}`);
  await request('POST', '/auth/logout', student, undefined, {}, 200);
  await request('GET', '/auth/me', student, undefined, {}, 401);
});
