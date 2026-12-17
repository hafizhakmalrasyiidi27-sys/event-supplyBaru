import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createVendorProductService } from '../services/vendor-product.service.mjs';

const schema = readFileSync(new URL('../database/test-fixtures/schema-v2.sql', import.meta.url), 'utf8');
// Test-only projection fixture. Production migrations must come from Dafa.
export function installCandidateFixture(db) {
  db.exec(`
  ALTER TABLE products ADD COLUMN moderation_status TEXT NOT NULL DEFAULT 'UNLOCKED'
    CHECK (moderation_status IN ('UNLOCKED', 'LOCKED', 'REVIEW_REQUIRED')
           AND (is_active = 0 OR moderation_status = 'UNLOCKED'));
  ALTER TABLE activity_logs ADD COLUMN target_product_id INTEGER REFERENCES products(product_id);
  `);
}

export const buy = { name: 'Fixture kit', unit: 'paket', transactionType: 'PURCHASE',
  mechanism: 'TIERED', minOrder: 10, categoryId: 1 };
export const complete = { priceTiers: [
  { minQty: 10, maxQty: 49, unitPrice: 25000 },
  { minQty: 50, maxQty: null, unitPrice: 20000 },
] };
export const id = value => ({ id: String(value) });

export function expectError(operation, status, code, field) {
  assert.throws(operation, error => {
    assert.equal(error.status, status);
    assert.equal(error.publicCode, code);
    if (field) assert.ok(error.errors.some(item => item.field === field));
    if (status >= 500) {
      assert.equal(error.message, 'Internal server error');
      assert.equal(error.cause, undefined);
    }
    return true;
  });
}

export function setup(t, { initializeManagementSchema, path = ':memory:', serviceOptions = {} } = {}) {
  const db = new DatabaseSync(path);
  t.after(() => db.close());
  db.exec(schema);
  initializeManagementSchema?.(db);
  db.exec("INSERT INTO categories(nama) VALUES ('Fixture category'), ('Fixture empty category')");
  let ms = Date.parse('2026-12-16T12:00:00Z');
  const now = () => ms;
  const service = createVendorProductService({
    db, now, persistenceApproved: Boolean(initializeManagementSchema), publicationApproved: Boolean(initializeManagementSchema), ...serviceOptions,
  });

  function actor(label, verificationStatus = 'VERIFIED', role = 'VENDOR', purpose = 'LOGIN') {
    const { lastInsertRowid: userId } = db.prepare(
      "INSERT INTO users(nama,email,password_hash,role) VALUES (?,?,'fixture-unused-hash',?)",
    ).run(label, `${label}@example.invalid`, role);
    const { lastInsertRowid: sessionId } = db.prepare(
      "INSERT INTO sessions(user_id,token_hash,purpose,expires_at) VALUES (?,?,?,'2026-12-17T00:00:00Z')",
    ).run(userId, `fixture-session-marker-${label}`, purpose);
    const vendorId = verificationStatus === null ? null : db.prepare(
      'INSERT INTO vendors(user_id,nama_vendor,status_verifikasi) VALUES (?,?,?)',
    ).run(userId, label, verificationStatus).lastInsertRowid;
    return { auth: { userId, sessionId, role }, vendorId };
  }
  const count = table => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
  return { db, now, service, actor, count, tick: () => { ms += 1000; } };
}
