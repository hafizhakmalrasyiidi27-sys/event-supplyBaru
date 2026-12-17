// Pembantu tes katalog. Bukan berkas tes (namanya tidak berakhiran .test.mjs).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

import { MIGRATIONS, migrateDatabase } from "../database/migrate.mjs";

const SCHEMA_V0 = readFileSync(
  fileURLToPath(new URL("../database/test-fixtures/schema-v0.sql", import.meta.url)),
  "utf8"
);
const tierBawaan = new WeakMap();
const bolehPublikasi = new WeakMap();

async function buatDb(t, migrasi, siapkanProdukLama, version = 3) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec("PRAGMA foreign_keys = ON");
  if (migrasi) {
    db.exec(SCHEMA_V0);
    siapkanProdukLama?.(db);
  }

  await (version === 2 ? migrateV2Fixture(db) : migrateDatabase(db));
  if (!migrasi && siapkanProdukLama) {
    // Hanya untuk uji baris NULL pada skema baru. Pulihkan trigger segera.
    const { sql } = db.prepare(
      "SELECT sql FROM sqlite_schema WHERE name = 'trg_products_tipe_wajib'"
    ).get();
    db.exec("DROP TRIGGER trg_products_tipe_wajib");
    try {
      siapkanProdukLama(db);
    } finally {
      db.exec(sql);
    }
  }
  return db;
}

export function migrateV2Fixture(db) {
  return migrateDatabase(db, { migrations: MIGRATIONS.slice(0, 2),
    schemaSql: readFileSync(new URL('../database/test-fixtures/schema-v2.sql', import.meta.url), 'utf8') });
}
export const JENIS_DB_V2 = [
  ["database baru", (t, siapkan) => buatDb(t, false, siapkan, 2)],
  ["database hasil migrasi", (t, siapkan) => buatDb(t, true, siapkan, 2)],
];
export const JENIS_DB = [
  ["database baru", (t, siapkan) => buatDb(t, false, siapkan)],
  ["database hasil migrasi", (t, siapkan) => buatDb(t, true, siapkan)],
];

let nomor = 0;
const unik = (awalan) => `${awalan}-${++nomor}`;

export function tambahUser(db, { email, role = "VENDOR", status = "ACTIVE" } = {}) {
  return Number(
    db
      .prepare("INSERT INTO users (nama, email, password_hash, role, status_akun) VALUES (?, ?, 'hash-uji', ?, ?)")
      .run(unik("User"), email ?? `${unik("u")}@example.com`, role, status).lastInsertRowid
  );
}

// Membuat user VENDOR + vendors sekaligus. Mengembalikan vendor_id.
export function tambahVendor(db, o = {}) {
  const userId = o.userId ?? tambahUser(db, { role: o.role ?? "VENDOR", status: o.statusAkun ?? "ACTIVE" });
  return Number(
    db
      .prepare(
        `INSERT INTO vendors (user_id, nama_vendor, alamat, deskripsi, status_verifikasi, bukti_supplier)
         VALUES (?, ?, ?, ?, ?, 'rahasia.pdf')`
      )
      .run(userId, o.nama ?? unik("Vendor"), o.alamat ?? null, o.deskripsi ?? null, o.status ?? "VERIFIED")
      .lastInsertRowid
  );
}

export function tambahKategori(db, nama = unik("Kategori"), deskripsi = null) {
  return Number(
    db.prepare("INSERT INTO categories (nama, deskripsi) VALUES (?, ?)").run(nama, deskripsi).lastInsertRowid
  );
}

// Default: produk PURCHASE TIERED yang lolos semua syarat visibilitas.
export function tambahProduk(db, o) {
  const tipe = o.tipe === undefined ? "PURCHASE" : o.tipe;
  const mekanisme = o.mekanisme ?? "TIERED";
  const jenis = o.jenis ?? (tipe === "SERVICE" ? "SERVICE" : "GOODS");
  const stok = o.stok === undefined ? (jenis === "GOODS" ? 10 : null) : o.stok;
  const aktif = o.aktif === undefined ? 1 : o.aktif;
  if (!db.prepare("SELECT 1 FROM pragma_table_info('products') WHERE name='moderation_status'").get()) {
    return Number(db.prepare("INSERT INTO products (vendor_id,category_id,nama,spesifikasi,satuan,mekanisme,jenis,transaction_type,rental_price_unit,min_order,harga_mulai,stok,is_active,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(o.vendorId,o.categoryId,o.nama ?? unik("Produk"),o.spesifikasi ?? null,o.satuan ?? "pcs",mekanisme,jenis,tipe,
        o.rentalPriceUnit === undefined ? (tipe === "RENTAL" ? "DAY" : null) : o.rentalPriceUnit,
        o.minOrder ?? 1,o.hargaMulai === undefined ? 1000 : o.hargaMulai,stok,aktif,o.updatedAt ?? "2026-12-01T00:00:00Z").lastInsertRowid);
  }
  const status = o.moderationStatus ?? (mekanisme === "TIERED" ? "REVIEW_REQUIRED" : "UNLOCKED");
  const id = Number(
    db
      .prepare(
        `INSERT INTO products
           (vendor_id, category_id, nama, spesifikasi, satuan, mekanisme, jenis, transaction_type,
            rental_price_unit, min_order, harga_mulai, stok, is_active, moderation_status, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        o.vendorId,
        o.categoryId,
        o.nama ?? unik("Produk"),
        o.spesifikasi ?? null,
        o.satuan ?? "pcs",
        mekanisme,
        jenis,
        tipe,
        o.rentalPriceUnit === undefined ? (tipe === "RENTAL" ? "DAY" : null) : o.rentalPriceUnit,
        o.minOrder ?? 1,
        o.hargaMulai === undefined ? 1000 : o.hargaMulai,
        stok,
        mekanisme === "TIERED" ? 0 : aktif,
        mekanisme === "TIERED" ? "REVIEW_REQUIRED" : status,
        o.updatedAt ?? "2026-12-01T00:00:00Z"
      ).lastInsertRowid
  );
  let statusPublikasi = bolehPublikasi.get(db);
  if (!statusPublikasi) {
    statusPublikasi = new Map();
    bolehPublikasi.set(db, statusPublikasi);
  }
  statusPublikasi.set(id, aktif === 1);
  if (mekanisme === "TIERED" && o.tieredDraft !== true) {
    let idsTierBawaan = tierBawaan.get(db);
    if (!idsTierBawaan) {
      idsTierBawaan = new Set();
      tierBawaan.set(db, idsTierBawaan);
    }
    idsTierBawaan.add(id);
    db.prepare(
      "INSERT INTO price_tiers (product_id, min_qty, max_qty, harga_satuan) VALUES (?, ?, NULL, ?)"
    ).run(id, o.minOrder ?? 1, o.hargaMulai === undefined ? 1000 : o.hargaMulai);
    if (aktif === 1 && db.prepare(
      `SELECT 1
       FROM vendors v JOIN users u ON u.user_id = v.user_id
       WHERE v.vendor_id = ? AND v.status_verifikasi = 'VERIFIED'
         AND u.role = 'VENDOR' AND u.status_akun = 'ACTIVE'`
    ).get(o.vendorId)) {
      db.prepare(
        "UPDATE products SET is_active = 1, moderation_status = 'UNLOCKED' WHERE product_id = ?"
      ).run(id);
    }
  }
  return id;
}

// Bisa dipakai sebelum migrasi 001. Kolom baru tetap memakai nilai bawaan NULL.
export function tambahProdukLama(db, { vendorId, categoryId, nama = unik("Produk lama") }) {
  const punyaModerasi = db
    .prepare("PRAGMA table_info(products)")
    .all()
    .some((kolom) => kolom.name === "moderation_status");
  if (punyaModerasi) {
    return Number(db.prepare(
      `INSERT INTO products (vendor_id, category_id, nama, satuan, mekanisme, jenis, stok, is_active, moderation_status)
       VALUES (?, ?, ?, 'unit', 'TIERED', 'GOODS', 10, 0, 'REVIEW_REQUIRED')`
    ).run(vendorId, categoryId, nama).lastInsertRowid);
  }
  return Number(db.prepare(
    `INSERT INTO products (vendor_id, category_id, nama, satuan, mekanisme, jenis, stok)
     VALUES (?, ?, ?, 'unit', 'TIERED', 'GOODS', 10)`
  ).run(vendorId, categoryId, nama).lastInsertRowid);
}

export function tambahTier(db, productId, minQty, maxQty, harga) {
  const bawaan = tierBawaan.get(db);
  if (bawaan?.has(productId)) {
    db.prepare("UPDATE products SET is_active = 0, moderation_status = 'REVIEW_REQUIRED' WHERE product_id = ?").run(productId);
    db.prepare("DELETE FROM price_tiers WHERE product_id = ?").run(productId);
    bawaan.delete(productId);
  }
  const tierId = Number(
    db
      .prepare("INSERT INTO price_tiers (product_id, min_qty, max_qty, harga_satuan) VALUES (?, ?, ?, ?)")
      .run(productId, minQty, maxQty, harga).lastInsertRowid
  );
  const product = db.prepare(
    "SELECT mekanisme, min_order FROM products WHERE product_id = ?"
  ).get(productId);
  if (product?.mekanisme === "TIERED" && bolehPublikasi.has(db)) {
    const tiers = db.prepare(
      "SELECT min_qty, max_qty, harga_satuan FROM price_tiers WHERE product_id = ? ORDER BY min_qty"
    ).all(productId);
    const valid = tiers.length >= 1 && tiers.length <= 50
      && tiers[0].min_qty === product.min_order
      && tiers.every((tier, index) =>
        Number.isSafeInteger(tier.min_qty)
        && Number.isSafeInteger(tier.harga_satuan)
        && tier.min_qty > 0
        && tier.harga_satuan >= 0
        && (index === tiers.length - 1
          ? tier.max_qty === null
          : Number.isSafeInteger(tier.max_qty)
            && tier.max_qty >= tier.min_qty
            && tiers[index + 1].min_qty === tier.max_qty + 1)
      );
    const vendorLayak = db.prepare(
      `SELECT 1 FROM products p
       JOIN vendors v ON v.vendor_id = p.vendor_id
       JOIN users u ON u.user_id = v.user_id
       WHERE p.product_id = ? AND p.transaction_type IS NOT NULL
         AND v.status_verifikasi = 'VERIFIED'
         AND u.role = 'VENDOR' AND u.status_akun = 'ACTIVE'`
    ).get(productId);
    if (valid && vendorLayak && bolehPublikasi.get(db)?.get(productId) !== false) {
      const minimumPrice = Math.min(...tiers.map((tier) => tier.harga_satuan));
      db.prepare(
        `UPDATE products SET harga_mulai = ?, is_active = 1, moderation_status = 'UNLOCKED'
         WHERE product_id = ?`
      ).run(minimumPrice, productId);
    }
  }
  return tierId;
}

// Satu vendor terverifikasi + satu kategori, siap dipakai.
export function siapkanDasar(db) {
  const vendorId = tambahVendor(db, { nama: "Vendor Dasar" });
  const categoryId = tambahKategori(db, "Kategori Dasar");
  return { vendorId, categoryId };
}
