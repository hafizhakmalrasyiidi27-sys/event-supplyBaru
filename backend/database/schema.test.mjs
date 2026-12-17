import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const schemaPath = fileURLToPath(new URL("./schema.sql", import.meta.url));
const schemaSql = readFileSync(schemaPath, "utf8");

function buatDb() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(schemaSql);
  return db;
}

test("email kembar ditolak, tanpa membedakan huruf besar/kecil", () => {
  const db = buatDb();
  const insert = db.prepare(
    "INSERT INTO users (nama, email, password_hash, role) VALUES (?, ?, ?, ?)"
  );

  insert.run("Satu", "tes@example.com", "hash-uji", "STUDENT");

  assert.throws(
    () => insert.run("Dua", "TES@example.com", "hash-uji", "STUDENT"),
    /UNIQUE/
  );

  db.close();
});

function siapkanVendor(db) {
  db.exec(`
    INSERT INTO users (nama, email, password_hash, role)
      VALUES ('Vendor Uji', 'vendor@example.com', 'hash-uji', 'VENDOR');
    INSERT INTO vendors (user_id, nama_vendor) VALUES (1, 'Toko Uji');
    INSERT INTO categories (nama) VALUES ('Kategori Uji');
  `);
}

test("aturan stok: barang wajib stok, jasa wajib kosong", () => {
  const db = buatDb();
  siapkanVendor(db);
  const insert = db.prepare(
    `INSERT INTO products (vendor_id, category_id, nama, satuan, mekanisme, jenis, transaction_type, stok, is_active, moderation_status)
     VALUES (1, 1, ?, 'pcs', 'TIERED', ?, ?, ?, 0, 'REVIEW_REQUIRED')`
  );

  insert.run("Barang ber-stok", "GOODS", "PURCHASE", 10);
  insert.run("Jasa tanpa stok", "SERVICE", "SERVICE", null);

  assert.throws(() => insert.run("Barang tanpa stok", "GOODS", "PURCHASE", null), /CHECK/);
  assert.throws(() => insert.run("Barang stok negatif", "GOODS", "PURCHASE", -1), /CHECK/);
  assert.throws(() => insert.run("Jasa ber-stok", "SERVICE", "SERVICE", 5), /CHECK/);

  db.close();
});

test("riwayat status tidak bisa diubah atau dihapus", () => {
  const db = buatDb();
  siapkanVendor(db);
  db.exec(`
    INSERT INTO procurement_lists (user_id, nama_event) VALUES (1, 'Event Uji');
    INSERT INTO orders (list_id, vendor_id, kode_order) VALUES (1, 1, 'ES-0001');
    INSERT INTO order_status_histories (order_id, changed_by, status_baru)
      VALUES (1, 1, 'PENDING');
  `);

  assert.throws(
    () => db.exec("UPDATE order_status_histories SET status_baru = 'COMPLETED'"),
    /append-only/
  );
  assert.throws(
    () => db.exec("DELETE FROM order_status_histories"),
    /append-only/
  );

  db.close();
});

test("foreign key menolak user yang tidak ada", () => {
  const db = buatDb();

  assert.throws(
    () => db.exec("INSERT INTO vendors (user_id, nama_vendor) VALUES (999, 'Toko Hantu')"),
    /FOREIGN KEY/
  );

  db.close();
});

test("satu item hanya boleh punya satu penawaran ACCEPTED", () => {
  const db = buatDb();
  siapkanVendor(db);
  db.exec(`
    INSERT INTO products (vendor_id, category_id, nama, satuan, mekanisme, jenis, transaction_type, is_active, moderation_status)
      VALUES (1, 1, 'Jasa Uji', 'paket', 'RFQ', 'SERVICE', 'SERVICE', 0, 'REVIEW_REQUIRED');
    INSERT INTO procurement_lists (user_id, nama_event) VALUES (1, 'Event Uji');
    INSERT INTO orders (list_id, vendor_id, kode_order) VALUES (1, 1, 'ES-0001');
    INSERT INTO order_items (order_id, product_id, qty, nama_produk_snapshot, satuan_snapshot, mekanisme_snapshot, transaction_type_snapshot)
      VALUES (1, 1, 1, 'Jasa Uji', 'paket', 'RFQ', 'SERVICE');
  `);
  const insert = db.prepare(
    "INSERT INTO quotations (order_item_id, harga_satuan, berlaku_sampai, status) VALUES (1, ?, ?, ?)"
  );

  insert.run(100000, "2027-01-01T00:00:00Z", "SUPERSEDED");
  insert.run(90000, "2027-01-01T00:00:00Z", "SUPERSEDED");
  insert.run(80000, "2027-01-01T00:00:00Z", "ACCEPTED");

  assert.throws(
    () => insert.run(70000, "2027-01-01T00:00:00Z", "ACCEPTED"),
    /UNIQUE/
  );
  assert.throws(
    () => insert.run(60000, null, "OFFERED"),
    /NOT NULL/
  );

  db.close();
});
