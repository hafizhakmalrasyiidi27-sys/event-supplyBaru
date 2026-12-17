import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

import { MIGRATIONS, migrateDatabase } from "./migrate.mjs";

const SCHEMA_V0 = readFileSync(
  fileURLToPath(new URL("./test-fixtures/schema-v0.sql", import.meta.url)),
  "utf8"
);
const SEED_SQL = readFileSync(fileURLToPath(new URL("./seed.sql", import.meta.url)), "utf8");

function dbMem(t) {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  t.after(() => db.close());
  return db;
}

async function dbV2(t) {
  const db = dbMem(t);
  db.exec(SCHEMA_V0);
  db.exec(`
    INSERT INTO users (nama, email, password_hash, role) VALUES
      ('Admin', 'admin@example.invalid', 'fixture', 'ADMIN'),
      ('Vendor', 'vendor@example.invalid', 'fixture', 'VENDOR');
    INSERT INTO vendors (user_id, nama_vendor, status_verifikasi) VALUES (2, 'Vendor', 'VERIFIED');
    INSERT INTO categories (nama) VALUES ('Kategori');
  `);
  await migrateDatabase(db, { migrations: MIGRATIONS.slice(0, 2) });
  return db;
}

function product(db, { name, minOrder = 1, startingPrice = 100, mechanism = "TIERED", type = "PURCHASE", kind = "GOODS" }) {
  const stock = kind === "GOODS" ? 10 : null;
  const hasModeration = db.prepare("PRAGMA table_info(products)").all()
    .some((column) => column.name === "moderation_status");
  const moderationColumns = hasModeration ? ", is_active, moderation_status" : "";
  const moderationValues = hasModeration ? ", 0, 'REVIEW_REQUIRED'" : "";
  return Number(db.prepare(
    `INSERT INTO products
       (vendor_id, category_id, nama, satuan, mekanisme, jenis, min_order, harga_mulai, stok,
        transaction_type, rental_price_unit${moderationColumns})
     VALUES (1, 1, ?, 'unit', ?, ?, ?, ?, ?, ?, ?${moderationValues})`
  ).run(name, mechanism, kind, minOrder, startingPrice, stock, type, type === "RENTAL" ? "DAY" : null).lastInsertRowid);
}

function tier(db, productId, min, max, price) {
  db.prepare(
    "INSERT INTO price_tiers (product_id, min_qty, max_qty, harga_satuan) VALUES (?, ?, ?, ?)"
  ).run(productId, min, max, price);
}

test("Migration 003 only keeps strictly eligible legacy products active", async (t) => {
  const db = await dbV2(t);
  const eligible = product(db, { name: "Tiered valid", minOrder: 2, startingPrice: 80 });
  tier(db, eligible, 2, 4, 80);
  tier(db, eligible, 5, null, 120);

  const startsAboveMoq = product(db, { name: "Tiered MOQ mismatch", minOrder: 2, startingPrice: 80 });
  tier(db, startsAboveMoq, 3, null, 80);

  const gap = product(db, { name: "Tiered gap", minOrder: 2, startingPrice: 80 });
  tier(db, gap, 2, 4, 80);
  tier(db, gap, 6, null, 120);

  const validTierLimit = product(db, { name: "Fifty tiers", startingPrice: 1 });
  for (let min = 1; min <= 50; min += 1) {
    tier(db, validTierLimit, min, min === 50 ? null : min, 1);
  }

  const tooManyTiers = product(db, { name: "Tiered too many", startingPrice: 1 });
  for (let min = 1; min <= 51; min += 1) {
    tier(db, tooManyTiers, min, min === 51 ? null : min, 1);
  }

  const earlyOpenEnded = product(db, { name: "Tiered early open-ended", startingPrice: 80 });
  tier(db, earlyOpenEnded, 2, null, 80);
  tier(db, earlyOpenEnded, 3, null, 120);

  const startPriceMismatch = product(db, { name: "Tiered starting price mismatch", startingPrice: 90 });
  tier(db, startPriceMismatch, 1, null, 80);

  const rfq = product(db, {
    name: "RFQ no tier",
    mechanism: "RFQ",
    type: "SERVICE",
    kind: "SERVICE",
    startingPrice: null,
  });
  const indicativeRfq = product(db, {
    name: "RFQ indicative price",
    mechanism: "RFQ",
    type: "SERVICE",
    kind: "SERVICE",
    startingPrice: 500,
  });

  await migrateDatabase(db);

  const state = (id) => db.prepare(
    "SELECT is_active, moderation_status FROM products WHERE product_id = ?"
  ).get(id);
  assert.deepEqual({ ...state(eligible) }, { is_active: 1, moderation_status: "UNLOCKED" });
  assert.deepEqual({ ...state(startsAboveMoq) }, { is_active: 0, moderation_status: "REVIEW_REQUIRED" });
  assert.deepEqual({ ...state(gap) }, { is_active: 0, moderation_status: "REVIEW_REQUIRED" });
  assert.deepEqual({ ...state(validTierLimit) }, { is_active: 1, moderation_status: "UNLOCKED" });
  assert.deepEqual({ ...state(tooManyTiers) }, { is_active: 0, moderation_status: "REVIEW_REQUIRED" });
  assert.deepEqual({ ...state(earlyOpenEnded) }, { is_active: 0, moderation_status: "REVIEW_REQUIRED" });
  assert.deepEqual({ ...state(startPriceMismatch) }, { is_active: 0, moderation_status: "REVIEW_REQUIRED" });
  assert.deepEqual({ ...state(rfq) }, { is_active: 1, moderation_status: "UNLOCKED" });
  assert.deepEqual({ ...state(indicativeRfq) }, { is_active: 1, moderation_status: "UNLOCKED" });
});

test("TIERED draft tiers may have gaps but cannot begin below MOQ or overlap", async (t) => {
  const db = dbMem(t);
  await migrateDatabase(db);
  db.exec(`
    INSERT INTO users (nama, email, password_hash, role) VALUES ('Vendor', 'v@example.invalid', 'fixture', 'VENDOR');
    INSERT INTO vendors (user_id, nama_vendor, status_verifikasi) VALUES (1, 'Vendor', 'VERIFIED');
    INSERT INTO categories (nama) VALUES ('Kategori');
  `);
  const id = product(db, { name: "Draft", minOrder: 10 });
  tier(db, id, 12, 15, 100);
  tier(db, id, 20, 25, 80);
  assert.throws(
    () => db.prepare("UPDATE products SET is_active = 1, moderation_status = 'UNLOCKED' WHERE product_id = ?").run(id),
    /produk tidak memenuhi syarat publikasi/
  );
  assert.throws(() => tier(db, id, 9, 11, 120), /tier TIERED tidak valid atau tumpang tindih/);
  assert.throws(() => tier(db, id, 15, 20, 120), /tier TIERED tidak valid atau tumpang tindih/);
  assert.throws(
    () => tier(db, id, 30, null, 9007199254740992n),
    /tier TIERED tidak valid atau tumpang tindih/
  );
  assert.throws(
    () => tier(db, id, 9007199254740992n, null, 100),
    /tier TIERED tidak valid atau tumpang tindih/
  );
  assert.throws(
    () => db.prepare("UPDATE products SET min_order = 13 WHERE product_id = ?").run(id),
    /tier TIERED tidak boleh dimulai di bawah MOQ/
  );
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM price_tiers WHERE product_id = ?").get(id).n, 2);
});

test("publikasi TIERED menerapkan CP09 dan RFQ tidak memerlukan tier", async (t) => {
  const db = dbMem(t);
  await migrateDatabase(db);
  db.exec(`
    INSERT INTO users (nama, email, password_hash, role) VALUES ('Vendor', 'v@example.invalid', 'fixture', 'VENDOR');
    INSERT INTO vendors (user_id, nama_vendor, status_verifikasi) VALUES (1, 'Vendor', 'VERIFIED');
    INSERT INTO categories (nama) VALUES ('Kategori');
  `);
  const publikasikan = (id) => db.prepare(
    "UPDATE products SET is_active = 1, moderation_status = 'UNLOCKED' WHERE product_id = ?"
  ).run(id);

  const valid = product(db, { name: "Valid ascending and descending", minOrder: 2, startingPrice: 15 });
  tier(db, valid, 2, 4, 20);
  tier(db, valid, 5, 9, 30);
  tier(db, valid, 10, null, 15);
  assert.equal(publikasikan(valid).changes, 1);

  const aboveMoq = product(db, { name: "Above MOQ", minOrder: 1, startingPrice: 100 });
  tier(db, aboveMoq, 2, null, 100);
  assert.throws(() => publikasikan(aboveMoq), /produk tidak memenuhi syarat publikasi/);

  const gap = product(db, { name: "Gap", startingPrice: 100 });
  tier(db, gap, 1, 2, 100);
  tier(db, gap, 4, null, 100);
  assert.throws(() => publikasikan(gap), /produk tidak memenuhi syarat publikasi/);

  const priceMismatch = product(db, { name: "Price mismatch", startingPrice: 99 });
  tier(db, priceMismatch, 1, null, 100);
  assert.throws(() => publikasikan(priceMismatch), /produk tidak memenuhi syarat publikasi/);

  const tooMany = product(db, { name: "51 tiers", startingPrice: 100 });
  for (let min = 1; min <= 51; min += 1) {
    tier(db, tooMany, min, min === 51 ? null : min, 100);
  }
  assert.throws(() => publikasikan(tooMany), /produk tidak memenuhi syarat publikasi/);

  for (const [name, price] of [["RFQ no price", null], ["RFQ indicative price", 500]]) {
    const rfq = product(db, {
      name, mechanism: "RFQ", type: "SERVICE", kind: "SERVICE", startingPrice: price,
    });
    assert.equal(publikasikan(rfq).changes, 1);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM price_tiers WHERE product_id = ?").get(rfq).n, 0);
  }
});

test("seed berulang tidak membuka kembali produk yang sudah dimoderasi", async (t) => {
  const db = dbMem(t);
  await migrateDatabase(db);
  db.exec(`
    INSERT INTO users (nama, email, password_hash, role) VALUES
      ('Admin', 'admin@example.com', 'fixture', 'ADMIN'),
      ('Vendor', 'vendor.verified@example.com', 'fixture', 'VENDOR'),
      ('Vendor pending', 'vendor.pending@example.com', 'fixture', 'VENDOR');
    INSERT INTO vendors (user_id, nama_vendor, status_verifikasi)
      VALUES (2, 'Vendor Demo', 'VERIFIED'), (3, 'Vendor Pending', 'PENDING');
  `);

  db.exec(SEED_SQL);
  const productId = db.prepare("SELECT product_id FROM products WHERE nama = 'Seminar Kit Basic'").get().product_id;
  assert.equal(
    db.prepare(
      `SELECT COUNT(*) AS n FROM products
       WHERE is_active = 0 AND moderation_status = 'REVIEW_REQUIRED'`
    ).get().n,
    4
  );
  db.prepare("UPDATE products SET is_active = 0, moderation_status = 'LOCKED' WHERE product_id = ?").run(productId);
  db.exec(SEED_SQL);
  db.exec(SEED_SQL);

  assert.deepEqual(
    { ...db.prepare("SELECT is_active, moderation_status FROM products WHERE product_id = ?").get(productId) },
    { is_active: 0, moderation_status: "LOCKED" }
  );
});
