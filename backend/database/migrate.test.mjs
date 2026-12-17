import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { LATEST_VERSION, MIGRATIONS, migrateDatabase } from "./migrate.mjs";

const SCHEMA_LAMA = readFileSync(
  fileURLToPath(new URL("./test-fixtures/schema-v0.sql", import.meta.url)),
  "utf8"
);
const SEED_SQL = readFileSync(fileURLToPath(new URL("./seed.sql", import.meta.url)), "utf8");
const WAKTU_TETAP = () => new Date("2026-12-15T10:00:00.000Z");

// ---------- pembantu ----------

// Pembersihan dijalankan terbalik (yang terakhir didaftarkan dulu), jadi koneksi
// database ditutup sebelum folder sementaranya dihapus. Di Windows, berkas yang
// masih terbuka tidak bisa dihapus.
const PEMBERSIH = new WeakMap();
function bersihkanNanti(t, fungsi) {
  if (!PEMBERSIH.has(t)) {
    const daftar = [];
    PEMBERSIH.set(t, daftar);
    t.after(() => {
      for (const f of daftar.reverse()) f();
    });
  }
  PEMBERSIH.get(t).push(fungsi);
}

function dbLama(t, berkas) {
  const db = new DatabaseSync(berkas ?? ":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(SCHEMA_LAMA);
  bersihkanNanti(t, () => db.close());
  return db;
}

function folderSementara(t) {
  const folder = mkdtempSync(join(tmpdir(), "es-migrasi-"));
  bersihkanNanti(t, () =>
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  );
  return folder;
}

// Data bergaya database lama: semua tabel utama berisi, tanpa kolom baru.
function isiDataLama(db) {
  db.exec(`
    INSERT INTO users (nama, email, password_hash, role) VALUES
      ('Admin Uji', 'admin@example.com', 'hash-uji', 'ADMIN'),
      ('Vendor Uji', 'vendor@example.com', 'hash-uji', 'VENDOR'),
      ('Mahasiswa Uji', 'mhs@example.com', 'hash-uji', 'STUDENT');
    INSERT INTO categories (nama) VALUES ('Kategori Uji');
    INSERT INTO vendors (user_id, nama_vendor, status_verifikasi) VALUES (2, 'Toko Uji', 'VERIFIED');
    INSERT INTO products (vendor_id, category_id, nama, satuan, mekanisme, jenis, stok) VALUES
      (1, 1, 'Barang Lama', 'pcs', 'TIERED', 'GOODS', 10),
      (1, 1, 'Jasa Lama', 'paket', 'RFQ', 'SERVICE', NULL);
    INSERT INTO price_tiers (product_id, min_qty, max_qty, harga_satuan) VALUES (1, 1, NULL, 5000);
    INSERT INTO procurement_lists (user_id, nama_event) VALUES (3, 'Event Lama');
    INSERT INTO procurement_items (list_id, product_id, qty) VALUES (1, 1, 5), (1, 2, 1);
    INSERT INTO orders (list_id, vendor_id, kode_order, status) VALUES (1, 1, 'ES-0001', 'CONFIRMED');
    INSERT INTO order_items (order_id, product_id, qty, nama_produk_snapshot, satuan_snapshot, mekanisme_snapshot, harga_satuan, subtotal)
      VALUES (1, 1, 5, 'Barang Lama', 'pcs', 'TIERED', 5000, 25000);
    INSERT INTO quotations (order_item_id, harga_satuan, berlaku_sampai, status)
      VALUES (1, 5000, '2027-01-01T00:00:00Z', 'ACCEPTED');
    INSERT INTO order_status_histories (order_id, changed_by, status_baru) VALUES (1, 2, 'CONFIRMED');
    INSERT INTO reviews (order_id, rating) VALUES (1, 5);
    INSERT INTO sessions (user_id, token_hash, purpose, expires_at)
      VALUES (3, 'token-bentuk-lama', 'LOGIN', '2027-01-01T00:00:00Z');
    INSERT INTO activity_logs (actor_id, action, result) VALUES (3, 'LOGIN', 'SUCCESS');
  `);
}

const TABEL = [
  "users", "categories", "vendors", "products", "price_tiers", "sessions",
  "activity_logs", "procurement_lists", "procurement_items", "orders",
  "order_items", "quotations", "order_status_histories", "reviews",
];

function fotoTabel(db) {
  const hasil = {};
  for (const nama of TABEL) {
    const kolom = db.prepare(`PRAGMA table_info(${nama})`).all().map((k) => k.name);
    hasil[nama] = { kolom, baris: db.prepare(`SELECT * FROM ${nama} ORDER BY 1`).all().map((b) => ({ ...b })) };
  }
  return hasil;
}

function struktur(db) {
  const hasil = { tabel: {}, trigger: [], indeks: {} };
  for (const nama of TABEL) {
    hasil.tabel[nama] = {
      kolom: db
        .prepare(`PRAGMA table_xinfo(${nama})`)
        .all()
        .map((k) => `${k.name}|${k.type}|${k.notnull}|${k.dflt_value}|${k.pk}`)
        .sort(),
      fk: db
        .prepare(`PRAGMA foreign_key_list(${nama})`)
        .all()
        .map((f) => `${f.from}>${f.table}.${f.to}|${f.on_delete}`)
        .sort(),
    };
    hasil.indeks[nama] = db
      .prepare(`PRAGMA index_list(${nama})`)
      .all()
      .filter((i) => i.origin !== "pk")
      .map((i) => {
        const kolom = db.prepare(`PRAGMA index_info(${i.name})`).all().map((c) => c.name).join(",");
        return `${i.unique}|${i.partial}|${kolom}`;
      })
      .sort();
  }
  hasil.trigger = db
    .prepare("SELECT name, tbl_name, sql FROM sqlite_master WHERE type = 'trigger' ORDER BY name")
    .all()
    .map((r) => `${r.name}|${r.tbl_name}|${r.sql.replace(/\s+/g, " ")}`);
  return hasil;
}

async function dbBaru(t) {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  bersihkanNanti(t, () => db.close());
  await migrateDatabase(db);
  return db;
}

async function dbMigrasi(t) {
  const db = dbLama(t);
  isiDataLama(db);
  await migrateDatabase(db);
  return db;
}

// Validator referensi untuk jadwal jasa: UTC ISO 8601, tanpa milidetik atau tepat
// tiga digit, akhiran Z wajib, jam 00-23, tanggal kalender asli.
function waktuUtcValid(teks) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d{3})?Z$/.exec(teks);
  if (!m) return false;
  const [tahun, bulan, hari, jam, menit, detik] = m.slice(1, 7).map(Number);
  if (jam > 23 || menit > 59 || detik > 59) return false;
  const d = new Date(0);
  d.setUTCFullYear(tahun, bulan - 1, hari);
  return d.getUTCFullYear() === tahun && d.getUTCMonth() === bulan - 1 && d.getUTCDate() === hari;
}

// Sampel deterministik: nilai valid, lalu mutasi satu atau dua karakter dari tiap nilai.
function sampelWaktu() {
  const dasar = [
    "2026-12-20T02:00:00Z", "2026-12-20T02:00:00.123Z", "2028-02-29T00:00:00Z",
    "2027-02-28T23:59:59.999Z", "2026-01-31T12:30:45Z", "2026-12-31T00:00:00.000Z",
  ];
  const huruf = "0123456789TZ:.- +x";
  let benih = 20261215;
  const acak = (n) => {
    benih = (benih * 1664525 + 1013904223) % 4294967296;
    return benih % n;
  };
  const hasil = new Set(dasar);
  for (const b of dasar) {
    for (let i = 0; i < 160; i++) {
      let x = b;
      const kali = 1 + acak(2);
      for (let k = 0; k < kali; k++) {
        const pos = acak(x.length + 1);
        const jenis = acak(3);
        if (jenis === 0) x = x.slice(0, pos) + huruf[acak(huruf.length)] + x.slice(pos + 1);
        else if (jenis === 1) x = x.slice(0, pos) + huruf[acak(huruf.length)] + x.slice(pos);
        else x = x.slice(0, pos) + x.slice(pos + 1);
      }
      hasil.add(x);
    }
  }
  for (const h of ["00", "12", "23", "24", "25", "99"]) hasil.add(`2026-12-20T${h}:00:00Z`);
  const nul = String.fromCharCode(0);
  for (const b of dasar) {
    hasil.add(b + nul);
    hasil.add(b + nul + "xyz");
    hasil.add(nul + b);
  }
  for (const k of ["", "1", "12", "123", "1234"]) {
    hasil.add(`2026-12-20T02:00:00.${k}Z`);
    hasil.add(`2026-12-20T02:00:00.${k}`);
    hasil.add(`2026-12-20T02:00:00.${k} `);
  }
  return [...hasil].filter((x) => x.length > 0);
}

// ---------- migrasi ----------

test("daftar migrasi berurutan dan versi terbaru dikenal", () => {
  assert.ok(MIGRATIONS.length >= 1);
  MIGRATIONS.forEach((m, i) => assert.equal(m.version, i + 1));
  assert.equal(LATEST_VERSION, MIGRATIONS.length);
});

test("database kosong dibuat dari schema.sql dengan versi terbaru dan tanpa cadangan", async (t) => {
  const folder = folderSementara(t);
  const berkas = join(folder, "baru.db");
  const db = new DatabaseSync(berkas);
  bersihkanNanti(t, () => db.close());

  const hasil = await migrateDatabase(db);

  assert.deepEqual(hasil, { dari: 0, ke: LATEST_VERSION, dibuat: true, backupPath: null });
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, LATEST_VERSION);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").get().n, 14);
  assert.deepEqual(readdirSync(folder).filter((n) => n.includes("pra-migrasi")), []);
});

test("database lama: data utuh, default kolom baru benar, versi naik", async (t) => {
  const db = dbLama(t);
  isiDataLama(db);
  const sebelum = fotoTabel(db);

  const hasil = await migrateDatabase(db);
  const sesudah = fotoTabel(db);

  assert.equal(hasil.dari, 0);
  assert.equal(hasil.ke, LATEST_VERSION);
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, LATEST_VERSION);

  for (const nama of TABEL) {
    const lama = sebelum[nama].kolom;
    assert.deepEqual(sesudah[nama].kolom.slice(0, lama.length), lama, `urutan kolom ${nama}`);
    const baruSaja = sesudah[nama].kolom.slice(lama.length);
    sesudah[nama].baris.forEach((baris, i) => {
      for (const k of lama) {
        const nilaiLama = nama === "products" && k === "is_active" ? 0 : sebelum[nama].baris[i][k];
        assert.deepEqual(baris[k], nilaiLama, `${nama}.${k}`);
      }
      for (const k of baruSaja) {
        const nilaiDefault =
          nama === "vendors" && k === "review_revision" ? 1 :
          nama === "products" && k === "moderation_status" ? "REVIEW_REQUIRED" :
          null;
        assert.equal(baris[k], nilaiDefault, `${nama}.${k} memiliki default migrasi`);
      }
    });
    assert.equal(sesudah[nama].baris.length, sebelum[nama].baris.length, nama);
  }
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});

test("database lama berkas: cadangan dibuat sebelum migrasi dan berisi struktur lama", async (t) => {
  const folder = folderSementara(t);
  const db = dbLama(t, join(folder, "lama.db"));
  db.exec("PRAGMA journal_mode = WAL");
  isiDataLama(db);

  const hasil = await migrateDatabase(db, { waktu: WAKTU_TETAP });

  assert.ok(hasil.backupPath.endsWith("lama.pra-migrasi-v0-20261215T100000Z.db"));
  // berakhiran .db supaya tertangkap aturan *.db di .gitignore dan tidak ikut ter-commit
  assert.match(hasil.backupPath, /\.db$/);
  assert.ok(existsSync(hasil.backupPath));

  const salinan = new DatabaseSync(hasil.backupPath);
  try {
    assert.equal(salinan.prepare("PRAGMA user_version").get().user_version, 0);
    assert.equal(salinan.prepare("SELECT COUNT(*) AS n FROM users").get().n, 3);
    const kolom = salinan.prepare("PRAGMA table_info(products)").all().map((k) => k.name);
    assert.equal(kolom.includes("transaction_type"), false);
  } finally {
    salinan.close();
  }
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, LATEST_VERSION);
});

test("backupDir menentukan folder cadangan", async (t) => {
  const folder = folderSementara(t);
  const cadangan = folderSementara(t);
  const db = dbLama(t, join(folder, "lama.db"));
  isiDataLama(db);

  const hasil = await migrateDatabase(db, { backupDir: cadangan, waktu: WAKTU_TETAP });

  assert.equal(hasil.backupPath, join(cadangan, "lama.pra-migrasi-v0-20261215T100000Z.db"));
});

test("database di memori dimigrasi tanpa cadangan", async (t) => {
  const db = dbLama(t);
  isiDataLama(db);
  const hasil = await migrateDatabase(db);
  assert.equal(hasil.backupPath, null);
  assert.equal(hasil.ke, LATEST_VERSION);
});

test("dijalankan dua kali: tidak ada perubahan dan tidak ada cadangan kedua", async (t) => {
  const folder = folderSementara(t);
  const db = dbLama(t, join(folder, "lama.db"));
  isiDataLama(db);

  await migrateDatabase(db, { waktu: WAKTU_TETAP });
  const jumlahBerkas = readdirSync(folder).length;
  const hasil = await migrateDatabase(db, { waktu: () => new Date("2026-12-16T00:00:00Z") });

  assert.deepEqual(hasil, { dari: LATEST_VERSION, ke: LATEST_VERSION, dibuat: false, backupPath: null });
  assert.equal(readdirSync(folder).length, jumlahBerkas);
});

test("database dengan versi lebih baru dari kode ditolak tanpa diubah", async (t) => {
  const db = dbLama(t);
  db.exec(`PRAGMA user_version = ${LATEST_VERSION + 1}`);
  await assert.rejects(() => migrateDatabase(db), /lebih baru/);
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, LATEST_VERSION + 1);
});

test("migrasi gagal di tengah: rollback penuh, versi dan struktur tidak berubah", async (t) => {
  const db = dbLama(t);
  isiDataLama(db);
  const rusak = [
    {
      version: 1,
      nama: "rusak",
      sql: "ALTER TABLE products ADD COLUMN contoh TEXT; SELECT * FROM tabel_tidak_ada;",
    },
  ];

  await assert.rejects(() => migrateDatabase(db, { migrations: rusak }), /tabel_tidak_ada/);

  assert.equal(db.prepare("PRAGMA user_version").get().user_version, 0);
  const kolom = db.prepare("PRAGMA table_info(products)").all().map((k) => k.name);
  assert.equal(kolom.includes("contoh"), false);
  assert.equal(db.isTransaction, false);

  await migrateDatabase(db); // setelah kegagalan, migrasi sungguhan tetap bisa jalan
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, LATEST_VERSION);
});

test("cadangan yang sudah ada tidak ditimpa dan migrasi dibatalkan", async (t) => {
  const folder = folderSementara(t);
  const db = dbLama(t, join(folder, "lama.db"));
  isiDataLama(db);
  const tujuan = join(folder, "lama.pra-migrasi-v0-20261215T100000Z.db");
  writeFileSync(tujuan, "bukan database, jangan ditimpa");

  await assert.rejects(() => migrateDatabase(db, { waktu: WAKTU_TETAP }), /sudah ada/);

  assert.equal(readFileSync(tujuan, "utf8"), "bukan database, jangan ditimpa");
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, 0);
});

test("daftar migrasi yang tidak berurutan ditolak", async (t) => {
  const db = dbLama(t);
  await assert.rejects(
    () => migrateDatabase(db, { migrations: [{ version: 2, sql: "SELECT 1;" }] }),
    /berurutan/
  );
});

test("data lama yang ambigu tetap NULL, bisa direkonsiliasi, dan item lama tetap bisa dibaca", async (t) => {
  const db = await dbMigrasi(t);

  const tipe = db.prepare("SELECT transaction_type FROM products ORDER BY product_id").all();
  assert.deepEqual(tipe.map((r) => r.transaction_type), [null, null]);

  db.prepare("UPDATE order_items SET qty = 6 WHERE order_item_id = 1").run();
  assert.equal(db.prepare("SELECT qty FROM order_items WHERE order_item_id = 1").get().qty, 6);

  // produk jasa tidak bisa direkonsiliasi ke RENTAL (jenis tidak cocok)
  assert.throws(
    () => db.prepare("UPDATE products SET transaction_type = 'RENTAL' WHERE product_id = 2").run(),
    /CHECK/
  );
  // rekonsiliasi ke RENTAL harus membawa satuan harga DAY
  assert.throws(
    () => db.prepare("UPDATE products SET transaction_type = 'RENTAL' WHERE product_id = 1").run(),
    /CHECK/
  );
  // rekonsiliasi dari NULL boleh satu kali
  db.prepare("UPDATE products SET transaction_type = 'RENTAL', rental_price_unit = 'DAY' WHERE product_id = 1").run();
  db.prepare("UPDATE products SET transaction_type = 'SERVICE' WHERE product_id = 2").run();
  // setelah ditentukan, tipe tidak boleh berganti atau dikosongkan
  for (const sql of [
    "UPDATE products SET transaction_type = 'PURCHASE', rental_price_unit = NULL WHERE product_id = 1",
    "UPDATE products SET transaction_type = NULL, rental_price_unit = NULL WHERE product_id = 1",
    "UPDATE products SET transaction_type = NULL WHERE product_id = 2",
  ]) {
    assert.throws(() => db.prepare(sql).run(), /tidak boleh diubah setelah ditentukan/, sql);
  }
});

test("seed.sql memberi pemetaan eksplisit pada produk demo database lama dan aman diulang", async (t) => {
  const db = dbLama(t);
  db.exec(`
    INSERT INTO users (nama, email, password_hash, role) VALUES
      ('Admin', 'admin@example.com', 'h', 'ADMIN'),
      ('Vendor', 'vendor.verified@example.com', 'h', 'VENDOR'),
      ('Vendor2', 'vendor.pending@example.com', 'h', 'VENDOR');
  `);
  // Seed versi lama (tanpa kolom baru), seperti database lokal yang sudah ada.
  const seedLama = SEED_SQL
    .replace(/jenis, transaction_type,\s*min_order, harga_mulai, stok, is_active, moderation_status/g, "jenis, min_order, harga_mulai, stok")
    .replace(/, 0, 'REVIEW_REQUIRED'/g, "")
    .replace(/'GOODS', 'PURCHASE', /g, "'GOODS', ")
    .replace(/'SERVICE', 'SERVICE', /g, "'SERVICE', ")
    .split("-- Pemetaan eksplisit")[0];
  db.exec(seedLama);
  await migrateDatabase(db);
  assert.deepEqual(
    db.prepare("SELECT transaction_type FROM products").all().map((r) => r.transaction_type),
    [null, null, null]
  );

  db.exec(SEED_SQL);
  db.exec(SEED_SQL);

  assert.deepEqual(
    db.prepare("SELECT nama, transaction_type FROM products ORDER BY product_id").all().map((r) => ({ ...r })),
    [
      { nama: "Seminar Kit Basic", transaction_type: "PURCHASE" },
      { nama: "Nasi Box Ayam", transaction_type: "PURCHASE" },
      { nama: "Jasa Foto Acara", transaction_type: "SERVICE" },
      { nama: "Sewa Sound System", transaction_type: "RENTAL" },
    ]
  );
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM price_tiers").get().n, 7);
});

test("seed.sql berjalan pada database baru dan aman diulang", async (t) => {
  const db = await dbBaru(t);
  db.exec(`
    INSERT INTO users (nama, email, password_hash, role) VALUES
      ('Admin', 'admin@example.com', 'h', 'ADMIN'),
      ('Vendor', 'vendor.verified@example.com', 'h', 'VENDOR'),
      ('Vendor2', 'vendor.pending@example.com', 'h', 'VENDOR');
  `);
  db.exec(SEED_SQL);
  db.exec(SEED_SQL);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM products WHERE transaction_type IS NOT NULL").get().n, 4);
});

// ---------- kesetaraan database baru vs hasil migrasi ----------

test("struktur database baru sama dengan database hasil migrasi", async (t) => {
  const baru = await dbBaru(t);
  const migrasi = await dbMigrasi(t);
  assert.deepEqual(struktur(migrasi), struktur(baru));
});

// ---------- perilaku constraint: dijalankan pada KEDUA jenis database ----------

const JENIS_DB = [
  ["database baru", dbBaru],
  ["database hasil migrasi", dbMigrasi],
];

function siapkanData(db) {
  const adaUser = db.prepare("SELECT COUNT(*) AS n FROM users").get().n > 0;
  if (!adaUser) {
    db.exec(`
      INSERT INTO users (nama, email, password_hash, role) VALUES
        ('Vendor Uji', 'vendor@example.com', 'hash-uji', 'VENDOR'),
        ('Mahasiswa Uji', 'mhs@example.com', 'hash-uji', 'STUDENT');
      INSERT INTO categories (nama) VALUES ('Kategori Uji');
      INSERT INTO vendors (user_id, nama_vendor) VALUES (1, 'Toko Uji');
      INSERT INTO procurement_lists (user_id, nama_event) VALUES (2, 'Event Uji');
    `);
  }
  const vendor = db.prepare("SELECT vendor_id FROM vendors LIMIT 1").get().vendor_id;
  const kategori = db.prepare("SELECT category_id FROM categories LIMIT 1").get().category_id;
  const daftar = db.prepare("SELECT list_id FROM procurement_lists LIMIT 1").get().list_id;
  let nomor = 0;

  const produk = (jenis, tipe) => {
    nomor += 1;
    return Number(
      db
        .prepare(
          `INSERT INTO products (vendor_id, category_id, nama, satuan, mekanisme, jenis, transaction_type, rental_price_unit, stok, is_active, moderation_status)
           VALUES (?, ?, ?, 'unit', 'TIERED', ?, ?, ?, ?, 0, 'REVIEW_REQUIRED')`
        )
        .run(
          vendor,
          kategori,
          `Produk uji ${Date.now()}-${nomor}-${Math.random()}`,
          jenis,
          tipe,
          tipe === "RENTAL" ? "DAY" : null,
          jenis === "GOODS" ? 10 : null
        )
        .lastInsertRowid
    );
  };

  const order = () => {
    nomor += 1;
    // satu order per vendor per daftar; buat daftar baru agar tidak bentrok UNIQUE
    const list = Number(
      db.prepare("INSERT INTO procurement_lists (user_id, nama_event) VALUES (2, ?)").run(`E${nomor}-${Math.random()}`).lastInsertRowid
    );
    return Number(
      db.prepare("INSERT INTO orders (list_id, vendor_id, kode_order) VALUES (?, ?, ?)").run(list, vendor, `K-${nomor}-${Math.random()}`).lastInsertRowid
    );
  };

  return { produk, order, daftar };
}

for (const [label, buat] of JENIS_DB) {
  test(`${label}: produk baru wajib punya tipe, dan tipe harus cocok dengan jenis`, async (t) => {
    const db = await buat(t);
    const { produk } = siapkanData(db);

    produk("GOODS", "PURCHASE");
    produk("GOODS", "RENTAL");
    produk("SERVICE", "SERVICE");

    assert.throws(() => produk("GOODS", null), /wajib diisi/);
    assert.throws(() => produk("GOODS", "SERVICE"), /CHECK/);
    assert.throws(() => produk("SERVICE", "PURCHASE"), /CHECK/);
    assert.throws(() => produk("SERVICE", "RENTAL"), /CHECK/);
    assert.throws(() => produk("GOODS", "LAINNYA"), /CHECK/);
    assert.throws(() => produk("GOODS", "purchase"), /CHECK/);
  });

  test(`${label}: item daftar pengadaan, tanggal sewa hanya untuk RENTAL`, async (t) => {
    const db = await buat(t);
    const { produk, daftar } = siapkanData(db);
    const sewa = produk("GOODS", "RENTAL");
    const beli = produk("GOODS", "PURCHASE");
    const jasa = produk("SERVICE", "SERVICE");
    const sisip = db.prepare(
      "INSERT INTO procurement_items (list_id, product_id, qty, rental_start_date, rental_end_date) VALUES (?, ?, 1, ?, ?)"
    );

    sisip.run(daftar, sewa, "2026-12-20", "2026-12-21");
    sisip.run(daftar, sewa, "2028-02-28", "2028-03-01"); // melewati 29 Februari kabisat
    sisip.run(daftar, sewa, null, null); // tanggal belum dipilih

    assert.throws(() => sisip.run(daftar, beli, "2026-12-20", "2026-12-21"), /tidak sesuai/);
    assert.throws(() => sisip.run(daftar, jasa, "2026-12-20", "2026-12-21"), /tidak sesuai/);
    assert.throws(() => sisip.run(daftar, sewa, "2026-12-20", "2026-12-20"), /CHECK/); // minimal 1 hari
    assert.throws(() => sisip.run(daftar, sewa, "2026-12-21", "2026-12-20"), /CHECK/);
    assert.throws(() => sisip.run(daftar, sewa, "2026-12-20", null), /CHECK/);
    assert.throws(() => sisip.run(daftar, sewa, null, "2026-12-21"), /CHECK/);
    for (const [mulai, akhir] of [
      ["2026-02-30", "2026-03-02"],
      ["2025-02-29", "2025-03-02"],
      ["2026-13-01", "2026-13-02"],
      ["2026-2-3", "2026-2-5"],
      ["2026-12-20 ", "2026-12-22"],
      ["2026-12-20", "2026-2-5"], // hanya tanggal akhir yang rusak
      ["2026-12-20", "2027-13-01"],
      ["2026-12-20", "2026-12-22 "],
      ["20 Desember", "21 Desember"],
    ]) {
      assert.throws(() => sisip.run(daftar, sewa, mulai, akhir), /CHECK/, `${mulai} ${akhir}`);
    }
  });

  test(`${label}: jadwal jasa hanya untuk SERVICE dan harus UTC ISO 8601 yang valid`, async (t) => {
    const db = await buat(t);
    const { produk, daftar } = siapkanData(db);
    const jasa = produk("SERVICE", "SERVICE");
    const beli = produk("GOODS", "PURCHASE");
    const sisip = db.prepare(
      "INSERT INTO procurement_items (list_id, product_id, qty, service_scheduled_at) VALUES (?, ?, 1, ?)"
    );

    sisip.run(daftar, jasa, "2026-12-20T02:00:00Z");
    sisip.run(daftar, jasa, "2026-12-20T02:00:00.123Z");
    sisip.run(daftar, jasa, "2026-12-20T23:59:59.999Z");
    sisip.run(daftar, jasa, "2028-02-29T00:00:00Z"); // tahun kabisat
    sisip.run(daftar, jasa, null);

    assert.throws(() => sisip.run(daftar, beli, "2026-12-20T02:00:00Z"), /tidak sesuai/);
    for (const salah of [
      "2026-02-30T00:00:00Z",
      "2026-12-20T24:00:00Z",
      "2026-12-20T24:00:00.000Z",
      "2026-12-20T25:00:00Z",
      "2026-12-20T02:60:00Z",
      "2026-12-20",
      "2026-12-20T02:00:00",
      "2026-12-20T02:00:00+07:00",
      "2026-12-20T02:00:00.1Z",
      "2026-12-20 02:00:00Z",
      "2026-12-20T02:00:00.1234", // 24 karakter tapi tanpa Z
      "2026-12-20T02:00:00.123", // tanpa Z
      "2026-12-20T02:00:00.123 ", // spasi di akhir
      "2026-12-20T02:00:00.12Z ", // dua digit lalu spasi
      "2026-12-20T02:00:00.12ZZ",
      "2026-12-20T02:00:00.abcZ",
      "2026-12-20T02:00:00Z ",
      " 2026-12-20T02:00:00Z",
      "2026-12-20T02:00:00zZ",
      "2026-12-20t02:00:00z",
      "2027-02-29T00:00:00Z",
      "besok",
    ]) {
      assert.throws(() => sisip.run(daftar, jasa, salah), /CHECK/, salah);
    }
  });

  test(`${label}: UPDATE item tidak bisa menyelipkan jadwal yang tidak sesuai tipe`, async (t) => {
    const db = await buat(t);
    const { produk, daftar } = siapkanData(db);
    const beli = produk("GOODS", "PURCHASE");
    db.prepare("INSERT INTO procurement_items (list_id, product_id, qty) VALUES (?, ?, 1)").run(daftar, beli);

    assert.throws(
      () => db.prepare("UPDATE procurement_items SET rental_start_date = '2026-12-20', rental_end_date = '2026-12-21'").run(),
      /tidak sesuai/
    );
    assert.throws(
      () => db.prepare("UPDATE procurement_items SET service_scheduled_at = '2026-12-20T02:00:00Z'").run(),
      /tidak sesuai/
    );
  });

  test(`${label}: CHECK jadwal jasa sama persis dengan validator referensi (procurement_items dan order_items)`, async (t) => {
    const db = await buat(t);
    const { produk, daftar, order } = siapkanData(db);
    const jasa = produk("SERVICE", "SERVICE");
    const sisipItem = db.prepare("INSERT INTO procurement_items (list_id, product_id, qty, service_scheduled_at) VALUES (?, ?, 1, ?)");
    const sisipOrder = db.prepare(
      `INSERT INTO order_items (order_id, product_id, qty, nama_produk_snapshot, satuan_snapshot, mekanisme_snapshot, transaction_type_snapshot, service_scheduled_at)
       VALUES (?, ?, 1, 'x', 'unit', 'TIERED', 'SERVICE', ?)`
    );
    const orderId = order();
    const diterima = (fungsi) => {
      try {
        fungsi();
        return true;
      } catch (e) {
        if (!/CHECK/.test(String(e.message))) throw e;
        return false;
      }
    };

    let adaTerima = 0;
    let adaTolak = 0;
    for (const sampel of sampelWaktu()) {
      const harapan = waktuUtcValid(sampel);
      assert.equal(diterima(() => sisipItem.run(daftar, jasa, sampel)), harapan, `procurement_items ${JSON.stringify(sampel)}`);
      assert.equal(diterima(() => sisipOrder.run(orderId, jasa, sampel)), harapan, `order_items ${JSON.stringify(sampel)}`);
      harapan ? adaTerima++ : adaTolak++;
    }
    assert.ok(adaTerima > 30 && adaTolak > 300, `sampel kurang beragam: ${adaTerima}/${adaTolak}`);
  });

  test(`${label}: transaction_type listing tidak bisa berganti setelah ditentukan`, async (t) => {
    const db = await buat(t);
    const { produk } = siapkanData(db);
    const beli = produk("GOODS", "PURCHASE");
    const sewa = produk("GOODS", "RENTAL");
    const jasa = produk("SERVICE", "SERVICE");

    const pesan = /tidak boleh diubah setelah ditentukan/;
    for (const [id, sql] of [
      [beli, "UPDATE products SET transaction_type = 'RENTAL', rental_price_unit = 'DAY' WHERE product_id = ?"],
      [beli, "UPDATE products SET transaction_type = 'SERVICE' WHERE product_id = ?"],
      [beli, "UPDATE products SET transaction_type = NULL WHERE product_id = ?"],
      [sewa, "UPDATE products SET transaction_type = 'PURCHASE', rental_price_unit = NULL WHERE product_id = ?"],
      [sewa, "UPDATE products SET transaction_type = NULL, rental_price_unit = NULL WHERE product_id = ?"],
      [jasa, "UPDATE products SET transaction_type = 'PURCHASE' WHERE product_id = ?"],
      [jasa, "UPDATE products SET transaction_type = 'RENTAL', rental_price_unit = 'DAY' WHERE product_id = ?"],
      [jasa, "UPDATE products SET transaction_type = NULL WHERE product_id = ?"],
    ]) {
      assert.throws(() => db.prepare(sql).run(id), pesan, sql);
    }

    // yang tetap boleh: menulis ulang tipe yang sama, menonaktifkan listing, mengubah kolom lain
    db.prepare("UPDATE products SET transaction_type = 'PURCHASE' WHERE product_id = ?").run(beli);
    db.prepare("UPDATE products SET is_active = 0, stok = 3, nama = 'Nama baru' WHERE product_id = ?").run(beli);
    db.prepare("UPDATE products SET is_active = 0 WHERE product_id = ?").run(sewa);
    const akhir = db.prepare("SELECT transaction_type AS t, is_active AS a FROM products WHERE product_id IN (?, ?) ORDER BY product_id").all(beli, sewa).map((r) => ({ ...r }));
    assert.deepEqual(akhir, [{ t: "PURCHASE", a: 0 }, { t: "RENTAL", a: 0 }]);

    // tipe lain dibuat lewat listing baru
    produk("GOODS", "RENTAL");
  });

  test(`${label}: jadwal jasa menolak NUL tertanam dan karakter tambahan setelah timestamp valid`, async (t) => {
    const db = await buat(t);
    const { produk, daftar, order } = siapkanData(db);
    const jasa = produk("SERVICE", "SERVICE");
    const orderId = order();
    const NUL = String.fromCharCode(0);

    const ditolakParam = (sampel) => {
      assert.throws(
        () => db.prepare("INSERT INTO procurement_items (list_id, product_id, qty, service_scheduled_at) VALUES (?, ?, 1, ?)").run(daftar, jasa, sampel),
        /CHECK/,
        `procurement_items ${JSON.stringify(sampel)}`
      );
      assert.throws(
        () =>
          db
            .prepare(
              `INSERT INTO order_items (order_id, product_id, qty, nama_produk_snapshot, satuan_snapshot, mekanisme_snapshot, transaction_type_snapshot, service_scheduled_at)
               VALUES (?, ?, 1, 'x', 'unit', 'TIERED', 'SERVICE', ?)`
            )
            .run(orderId, jasa, sampel),
        /CHECK/,
        `order_items ${JSON.stringify(sampel)}`
      );
    };
    for (const sampel of [
      `2026-12-20T02:00:00Z${NUL}`,
      `2026-12-20T02:00:00Z${NUL}xyz`,
      `2026-12-20T02:00:00.123Z${NUL}`,
      `2026-12-20T02:00:00.123Z${NUL}abc`,
      `2026-12-20T02:00:00${NUL}Z`,
      `${NUL}2026-12-20T02:00:00Z`,
    ]) {
      ditolakParam(sampel);
    }

    // lewat SQL literal dengan char(0), tanpa bergantung pada cara driver mengikat parameter
    for (const ekspresi of [
      "'2026-12-20T02:00:00Z' || char(0)",
      "'2026-12-20T02:00:00Z' || char(0) || 'xyz'",
      "'2026-12-20T02:00:00.123Z' || char(0) || 'abc'",
    ]) {
      assert.throws(
        () => db.exec(`INSERT INTO procurement_items (list_id, product_id, qty, service_scheduled_at) VALUES (${daftar}, ${jasa}, 1, ${ekspresi})`),
        /CHECK/,
        ekspresi
      );
    }

    // tanggal sewa juga tidak boleh membawa NUL
    const sewa = produk("GOODS", "RENTAL");
    for (const [mulai, akhir] of [
      [`2026-12-20${NUL}x`, "2026-12-22"],
      ["2026-12-20", `2026-12-22${NUL}x`],
      [`2026-12-20${NUL}`, `2026-12-22${NUL}`],
    ]) {
      assert.throws(
        () => db.prepare("INSERT INTO procurement_items (list_id, product_id, qty, rental_start_date, rental_end_date) VALUES (?, ?, 1, ?, ?)").run(daftar, sewa, mulai, akhir),
        /CHECK/
      );
    }

    // timestamp yang valid tetap diterima
    db.prepare("INSERT INTO procurement_items (list_id, product_id, qty, service_scheduled_at) VALUES (?, ?, 1, ?)").run(daftar, jasa, "2026-12-20T02:00:00.123Z");
  });

  test(`${label}: item order wajib punya snapshot tipe dan kolom per tipe konsisten`, async (t) => {
    const db = await buat(t);
    const { produk, order } = siapkanData(db);
    const P = {
      PURCHASE: produk("GOODS", "PURCHASE"),
      RENTAL: produk("GOODS", "RENTAL"),
      SERVICE: produk("SERVICE", "SERVICE"),
    };
    const K = [
      "transaction_type_snapshot", "stock_state", "rental_start_date", "rental_end_date",
      "rental_days", "service_scheduled_at", "rental_price_unit_snapshot",
    ];
    // tipe produk yang dipakai = tipe snapshot, kecuali ditentukan lain
    const sisip = (nilai, produkId = P[nilai[0]] ?? P.PURCHASE) =>
      db
        .prepare(
          `INSERT INTO order_items (order_id, product_id, qty, nama_produk_snapshot, satuan_snapshot, mekanisme_snapshot, ${K.join(", ")})
           VALUES (?, ?, 2, 'x', 'unit', 'TIERED', ${K.map(() => "?").join(", ")})`
        )
        .run(order(), produkId, ...nilai);

    // diterima
    sisip(["PURCHASE", "NOT_APPLIED", null, null, null, null, null]);
    sisip(["PURCHASE", "DEDUCTED", null, null, null, null, null]);
    sisip(["PURCHASE", "RESTORED", null, null, null, null, null]);
    sisip(["RENTAL", null, "2026-12-20", "2026-12-23", 3, null, "DAY"]);
    sisip(["SERVICE", null, null, null, null, "2026-12-20T02:00:00Z", null]);
    sisip(["SERVICE", null, null, null, null, null, null]);

    // snapshot wajib untuk item baru
    assert.throws(
      () =>
        db
          .prepare(
            "INSERT INTO order_items (order_id, product_id, qty, nama_produk_snapshot, satuan_snapshot, mekanisme_snapshot, harga_satuan) VALUES (?, ?, 2, 'x', 'unit', 'TIERED', 100)"
          )
          .run(order(), P.PURCHASE),
      /wajib diisi/
    );
    // PURCHASE
    assert.throws(() => sisip(["PURCHASE", null, null, null, null, null, null]), /CHECK/);
    assert.throws(() => sisip(["PURCHASE", "TIDAK_ADA", null, null, null, null, null]), /CHECK/);
    assert.throws(() => sisip(["PURCHASE", "DEDUCTED", "2026-12-20", "2026-12-21", 1, null, null]), /CHECK/);
    assert.throws(() => sisip(["PURCHASE", "DEDUCTED", null, null, null, null, "DAY"]), /CHECK|tidak sesuai dengan produk/);
    // RENTAL
    assert.throws(() => sisip(["RENTAL", null, null, null, null, null, "DAY"]), /CHECK/);
    assert.throws(() => sisip(["RENTAL", null, "2026-12-20", "2026-12-23", 3, null, null]), /CHECK|tidak sesuai dengan produk/); // satuan harga wajib
    assert.throws(() => sisip(["RENTAL", null, "2026-12-20", "2026-12-23", 3, null, "HOUR"]), /CHECK|tidak sesuai dengan produk/);
    assert.throws(() => sisip(["RENTAL", "DEDUCTED", "2026-12-20", "2026-12-23", 3, null, "DAY"]), /CHECK/);
    assert.throws(() => sisip(["RENTAL", null, "2026-12-20", "2026-12-23", 2, null, "DAY"]), /CHECK/); // hari salah hitung
    assert.throws(() => sisip(["RENTAL", null, "2026-12-20", "2026-12-23", 4, null, "DAY"]), /CHECK/);
    assert.throws(() => sisip(["RENTAL", null, "2026-12-20", "2026-12-20", 0, null, "DAY"]), /CHECK/);
    assert.throws(() => sisip(["RENTAL", null, "2026-02-30", "2026-03-03", 3, null, "DAY"]), /CHECK/);
    assert.throws(() => sisip(["RENTAL", null, "2026-12-20", "2026-12-23", 3, "2026-12-20T02:00:00Z", "DAY"]), /CHECK/);
    // SERVICE
    assert.throws(() => sisip(["SERVICE", "NOT_APPLIED", null, null, null, null, null]), /CHECK/);
    assert.throws(() => sisip(["SERVICE", null, "2026-12-20", "2026-12-21", 1, null, "DAY"]), /CHECK|tidak sesuai dengan produk/);
    assert.throws(() => sisip(["SERVICE", null, null, null, null, "2026-02-30T00:00:00Z", null]), /CHECK/);
    assert.throws(() => sisip(["SERVICE", null, null, null, null, "2026-12-20T24:00:00Z", null]), /CHECK/);
    assert.throws(() => sisip(["SERVICE", null, null, null, null, "2026-12-20T24:00:00.000Z", null]), /CHECK/);
    assert.throws(() => sisip(["SERVICE", null, null, null, null, "2026-12-20T02:00:00.1234", null]), /CHECK/);
    // tipe tidak dikenal
    assert.throws(() => sisip(["BARTER", null, null, null, null, null, null], P.PURCHASE), /CHECK|tidak sesuai dengan produk/);
  });

  test(`${label}: snapshot tipe harus sama dengan tipe produk saat INSERT`, async (t) => {
    const db = await buat(t);
    const { produk, order } = siapkanData(db);
    const beli = produk("GOODS", "PURCHASE");
    const sewa = produk("GOODS", "RENTAL");
    const jasa = produk("SERVICE", "SERVICE");
    const sisip = (produkId, tipe) => {
      const nilai = {
        PURCHASE: ["PURCHASE", "NOT_APPLIED", null, null, null, null, null],
        RENTAL: ["RENTAL", null, "2026-12-20", "2026-12-23", 3, null, "DAY"],
        SERVICE: ["SERVICE", null, null, null, null, null, null],
      }[tipe];
      return db
        .prepare(
          `INSERT INTO order_items (order_id, product_id, qty, nama_produk_snapshot, satuan_snapshot, mekanisme_snapshot,
             transaction_type_snapshot, stock_state, rental_start_date, rental_end_date, rental_days, service_scheduled_at, rental_price_unit_snapshot)
           VALUES (?, ?, 1, 'x', 'unit', 'TIERED', ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(order(), produkId, ...nilai);
    };

    sisip(beli, "PURCHASE");
    sisip(sewa, "RENTAL");
    sisip(jasa, "SERVICE");

    // setiap pasangan yang tidak cocok ditolak, walau isi kolomnya sendiri konsisten
    for (const [produkId, tipe] of [
      [beli, "RENTAL"], [beli, "SERVICE"],
      [sewa, "PURCHASE"], [sewa, "SERVICE"],
      [jasa, "PURCHASE"], [jasa, "RENTAL"],
    ]) {
      assert.throws(() => sisip(produkId, tipe), /tidak sesuai dengan produk/, `${produkId} ${tipe}`);
    }
  });

  test(`${label}: snapshot yang sudah ditetapkan tidak bisa diubah atau dikosongkan`, async (t) => {
    const db = await buat(t);
    const { produk, order } = siapkanData(db);
    const beli = produk("GOODS", "PURCHASE");
    const sewa = produk("GOODS", "RENTAL");
    const idItem = Number(
      db
        .prepare(
          `INSERT INTO order_items (order_id, product_id, qty, nama_produk_snapshot, satuan_snapshot, mekanisme_snapshot,
             transaction_type_snapshot, stock_state)
           VALUES (?, ?, 1, 'x', 'unit', 'TIERED', 'PURCHASE', 'NOT_APPLIED')`
        )
        .run(order(), beli).lastInsertRowid
    );
    const ubah = (sql) => db.prepare(sql).run(idItem);

    assert.throws(() => ubah("UPDATE order_items SET transaction_type_snapshot = NULL WHERE order_item_id = ?"), /tidak boleh diubah/);
    assert.throws(
      () =>
        ubah(
          `UPDATE order_items SET transaction_type_snapshot = 'RENTAL', stock_state = NULL, rental_start_date = '2026-12-20',
             rental_end_date = '2026-12-23', rental_days = 3, rental_price_unit_snapshot = 'DAY' WHERE order_item_id = ?`
        ),
      /tidak boleh diubah/
    );
    assert.throws(() => ubah("UPDATE order_items SET transaction_type_snapshot = 'SERVICE', stock_state = NULL WHERE order_item_id = ?"), /tidak boleh diubah/);
    assert.throws(() => ubah("UPDATE order_items SET rental_price_unit_snapshot = 'DAY' WHERE order_item_id = ?"), /tidak boleh diubah|CHECK/);
    // mengganti produk ke produk bertipe lain ditolak
    assert.throws(() => db.prepare("UPDATE order_items SET product_id = ? WHERE order_item_id = ?").run(sewa, idItem), /tidak sesuai dengan produk/);

    // yang masih boleh: menulis ulang nilai yang sama dan mengubah kolom lain
    ubah("UPDATE order_items SET transaction_type_snapshot = 'PURCHASE' WHERE order_item_id = ?");
    ubah("UPDATE order_items SET stock_state = 'DEDUCTED', qty = 3 WHERE order_item_id = ?");

    const akhir = db.prepare("SELECT transaction_type_snapshot AS t, stock_state AS s, qty FROM order_items WHERE order_item_id = ?").get(idItem);
    assert.deepEqual({ ...akhir }, { t: "PURCHASE", s: "DEDUCTED", qty: 3 });
  });

  test(`${label}: rental_price_unit hanya DAY dan hanya untuk produk RENTAL`, async (t) => {
    const db = await buat(t);
    const { produk } = siapkanData(db);
    const sisip = (jenis, tipe, unit) =>
      db
        .prepare(
          `INSERT INTO products (vendor_id, category_id, nama, satuan, mekanisme, jenis, transaction_type, rental_price_unit, stok, is_active, moderation_status)
           VALUES (1, 1, ?, 'unit', 'TIERED', ?, ?, ?, ?, 0, 'REVIEW_REQUIRED')`
        )
        .run(`P-${Math.random()}`, jenis, tipe, unit, jenis === "GOODS" ? 5 : null);

    sisip("GOODS", "RENTAL", "DAY");
    sisip("GOODS", "PURCHASE", null);
    sisip("SERVICE", "SERVICE", null);
    produk("GOODS", "RENTAL");

    assert.throws(() => sisip("GOODS", "RENTAL", null), /CHECK/);
    assert.throws(() => sisip("GOODS", "RENTAL", "HOUR"), /CHECK/);
    assert.throws(() => sisip("GOODS", "RENTAL", "day"), /CHECK/);
    assert.throws(() => sisip("GOODS", "RENTAL", ""), /CHECK/);
    assert.throws(() => sisip("GOODS", "PURCHASE", "DAY"), /CHECK/);
    assert.throws(() => sisip("SERVICE", "SERVICE", "DAY"), /CHECK/);
    // update: tidak bisa membuat RENTAL tanpa satuan atau membuang satuan dari RENTAL
    assert.throws(() => db.exec("UPDATE products SET rental_price_unit = NULL WHERE transaction_type = 'RENTAL'"), /CHECK/);
    assert.throws(() => db.exec("UPDATE products SET rental_price_unit = 'DAY' WHERE transaction_type = 'PURCHASE'"), /CHECK/);
  });

  test(`${label}: riwayat status dan aturan lama tetap berlaku`, async (t) => {
    const db = await buat(t);
    const { order } = siapkanData(db);
    const id = order();
    db.prepare("INSERT INTO order_status_histories (order_id, changed_by, status_baru) VALUES (?, 1, 'PENDING')").run(id);
    assert.throws(() => db.exec("UPDATE order_status_histories SET status_baru = 'COMPLETED'"), /append-only/);
    assert.throws(() => db.exec("DELETE FROM order_status_histories"), /append-only/);
  });
}

// ---------- rekonsiliasi snapshot item lama ----------

test("item lama tanpa snapshot bisa direkonsiliasi hanya ke tipe produknya, lalu terkunci", async (t) => {
  const db = await dbMigrasi(t);
  const ubah = (sql, ...p) => db.prepare(sql).run(...p);

  // produk masih ambigu (NULL): snapshot tidak boleh diisi
  assert.throws(
    () => ubah("UPDATE order_items SET transaction_type_snapshot = 'PURCHASE', stock_state = 'NOT_APPLIED' WHERE order_item_id = 1"),
    /tidak sesuai dengan produk/
  );

  ubah("UPDATE products SET transaction_type = 'PURCHASE' WHERE product_id = 1");

  // tipe yang tidak sama dengan produk ditolak
  assert.throws(
    () =>
      ubah(
        `UPDATE order_items SET transaction_type_snapshot = 'RENTAL', rental_start_date = '2026-12-20', rental_end_date = '2026-12-23',
           rental_days = 3, rental_price_unit_snapshot = 'DAY' WHERE order_item_id = 1`
      ),
    /tidak sesuai dengan produk/
  );
  assert.throws(
    () => ubah("UPDATE order_items SET transaction_type_snapshot = 'SERVICE' WHERE order_item_id = 1"),
    /tidak sesuai dengan produk/
  );
  // snapshot cocok tetapi stock_state belum ada: ditolak oleh CHECK blok
  assert.throws(() => ubah("UPDATE order_items SET transaction_type_snapshot = 'PURCHASE' WHERE order_item_id = 1"), /CHECK/);

  ubah("UPDATE order_items SET transaction_type_snapshot = 'PURCHASE', stock_state = 'NOT_APPLIED' WHERE order_item_id = 1");

  const baris = db.prepare("SELECT transaction_type_snapshot AS t, stock_state AS s FROM order_items WHERE order_item_id = 1").get();
  assert.deepEqual({ ...baris }, { t: "PURCHASE", s: "NOT_APPLIED" });
  assert.throws(
    () => ubah("UPDATE order_items SET transaction_type_snapshot = NULL, stock_state = NULL WHERE order_item_id = 1"),
    /tidak boleh diubah/
  );
});

test("CHECK blok snapshot tetap menjaga satuan harga walau trigger dilepas", async (t) => {
  const db = await dbBaru(t);
  const { produk, order } = siapkanData(db);
  const beli = produk("GOODS", "PURCHASE");
  for (const nama of [
    "trg_order_items_snapshot_sesuai_produk_insert",
    "trg_order_items_snapshot_sesuai_produk_update",
    "trg_order_items_snapshot_tetap",
  ]) {
    db.exec(`DROP TRIGGER ${nama}`);
  }
  const sisip = (tipe, stok, mulai, akhir, hari, unit) =>
    db
      .prepare(
        `INSERT INTO order_items (order_id, product_id, qty, nama_produk_snapshot, satuan_snapshot, mekanisme_snapshot,
           transaction_type_snapshot, stock_state, rental_start_date, rental_end_date, rental_days, rental_price_unit_snapshot)
         VALUES (?, ?, 1, 'x', 'unit', 'TIERED', ?, ?, ?, ?, ?, ?)`
      )
      .run(order(), beli, tipe, stok, mulai, akhir, hari, unit);

  sisip("RENTAL", null, "2026-12-20", "2026-12-21", 1, "DAY");
  assert.throws(() => sisip("RENTAL", null, "2026-12-20", "2026-12-21", 1, null), /CHECK/);
  assert.throws(() => sisip("RENTAL", null, "2026-12-20", "2026-12-21", 1, "HOUR"), /CHECK/);
  assert.throws(() => sisip("PURCHASE", "NOT_APPLIED", null, null, null, "DAY"), /CHECK/);
  assert.throws(() => sisip("SERVICE", null, null, null, null, "DAY"), /CHECK/);
});

// ---------- isolasi seed ----------

async function seedDenganVendorLain(t, { lama }) {
  const db = lama ? dbLama(t) : await dbBaru(t);
  db.exec(`
    INSERT INTO users (nama, email, password_hash, role) VALUES
      ('Admin', 'admin@example.com', 'h', 'ADMIN'),
      ('Vendor Lain', 'vendor.lain@example.com', 'h', 'VENDOR'),
      ('Vendor Demo', 'vendor.verified@example.com', 'h', 'VENDOR'),
      ('Vendor Demo 2', 'vendor.pending@example.com', 'h', 'VENDOR');
    INSERT INTO categories (nama) VALUES ('Seminar Kit'), ('Konsumsi'), ('Dokumentasi');
    INSERT INTO vendors (user_id, nama_vendor, status_verifikasi) VALUES (2, 'Vendor Lain', 'VERIFIED');
  `);
  // Produk vendor lain dengan nama yang SAMA dengan produk demo, dibuat sebelum seed.
  const kolom = lama ? "" : ", transaction_type, is_active, moderation_status";
  const nilai = (tipe) => (lama ? "" : `, '${tipe}', 0, 'REVIEW_REQUIRED'`);
  db.exec(`
    INSERT INTO products (vendor_id, category_id, nama, satuan, mekanisme, jenis, stok${kolom})
      VALUES (1, 1, 'Seminar Kit Basic', 'paket', 'TIERED', 'GOODS', 7${nilai("PURCHASE")}),
             (1, 2, 'Nasi Box Ayam', 'box', 'TIERED', 'GOODS', 9${nilai("PURCHASE")}),
             (1, 3, 'Jasa Foto Acara', 'paket', 'RFQ', 'SERVICE', NULL${nilai("SERVICE")});
  `);
  if (lama) await migrateDatabase(db);
  return db;
}

for (const lama of [true, false]) {
  test(`seed tidak menyentuh produk vendor lain yang bernama sama (${lama ? "database lama" : "database baru"})`, async (t) => {
    const db = await seedDenganVendorLain(t, { lama });
    const sebelum = db.prepare("SELECT product_id, nama, transaction_type, stok FROM products WHERE vendor_id = 1 ORDER BY product_id").all().map((r) => ({ ...r }));

    db.exec(SEED_SQL);
    db.exec(SEED_SQL); // aman diulang

    // produk vendor lain: tidak berubah, tidak mendapat tier harga
    const sesudah = db.prepare("SELECT product_id, nama, transaction_type, stok FROM products WHERE vendor_id = 1 ORDER BY product_id").all().map((r) => ({ ...r }));
    assert.deepEqual(sesudah, sebelum);
    assert.equal(
      db.prepare("SELECT COUNT(*) AS n FROM price_tiers WHERE product_id IN (SELECT product_id FROM products WHERE vendor_id = 1)").get().n,
      0
    );
    if (lama) {
      assert.deepEqual(sesudah.map((r) => r.transaction_type), [null, null, null]); // ambigu tetap ambigu
    }

    // produk demo tetap dibuat untuk akun vendor demo dan mendapat tier sendiri
    const demo = db
      .prepare(
        `SELECT p.nama, p.transaction_type FROM products p JOIN vendors v ON v.vendor_id = p.vendor_id
         JOIN users u ON u.user_id = v.user_id WHERE u.email = 'vendor.verified@example.com' ORDER BY p.product_id`
      )
      .all()
      .map((r) => ({ ...r }));
    assert.deepEqual(demo, [
      { nama: "Seminar Kit Basic", transaction_type: "PURCHASE" },
      { nama: "Nasi Box Ayam", transaction_type: "PURCHASE" },
      { nama: "Jasa Foto Acara", transaction_type: "SERVICE" },
      { nama: "Sewa Sound System", transaction_type: "RENTAL" },
    ]);
    assert.equal(
      db
        .prepare(
          `SELECT COUNT(*) AS n FROM price_tiers WHERE product_id IN (SELECT p.product_id FROM products p JOIN vendors v ON v.vendor_id = p.vendor_id
           JOIN users u ON u.user_id = v.user_id WHERE u.email = 'vendor.verified@example.com')`
        )
        .get().n,
      7
    );
  });
}

test("seed pada database lama tidak menebak produk demo milik vendor demo yang jenisnya tidak cocok", async (t) => {
  const db = dbLama(t);
  db.exec(`
    INSERT INTO users (nama, email, password_hash, role) VALUES
      ('Vendor Demo', 'vendor.verified@example.com', 'h', 'VENDOR');
    INSERT INTO categories (nama) VALUES ('Seminar Kit'), ('Konsumsi'), ('Dokumentasi');
    INSERT INTO vendors (user_id, nama_vendor, status_verifikasi) VALUES (1, 'CV Lain Nama', 'VERIFIED');
    -- produk dengan nama demo tetapi jenis SERVICE: bukan produk demo yang diketahui
    INSERT INTO products (vendor_id, category_id, nama, satuan, mekanisme, jenis, stok)
      VALUES (1, 1, 'Seminar Kit Basic', 'paket', 'RFQ', 'SERVICE', NULL);
  `);
  await migrateDatabase(db);
  db.exec(SEED_SQL);
  const baris = db.prepare("SELECT jenis, transaction_type FROM products WHERE nama = 'Seminar Kit Basic'").all().map((r) => ({ ...r }));
  assert.deepEqual(baris, [{ jenis: "SERVICE", transaction_type: null }]);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM price_tiers WHERE product_id = 1").get().n, 0);
});

test("seed melewati produk demo yang namanya kembar dalam satu vendor (database lama dan baru)", async (t) => {
  for (const lama of [true, false]) {
    const db = lama ? dbLama(t) : await dbBaru(t);
    db.exec(`
      INSERT INTO users (nama, email, password_hash, role) VALUES
        ('Vendor Demo', 'vendor.verified@example.com', 'h', 'VENDOR');
      INSERT INTO categories (nama) VALUES ('Seminar Kit'), ('Konsumsi'), ('Dokumentasi');
      INSERT INTO vendors (user_id, nama_vendor, status_verifikasi) VALUES (1, 'CV Maju Bersama', 'VERIFIED');
    `);
    const kolom = lama ? "" : ", transaction_type, is_active, moderation_status";
    const nilai = lama ? "" : ", 'PURCHASE', 0, 'REVIEW_REQUIRED'";
    db.exec(`
      INSERT INTO products (vendor_id, category_id, nama, satuan, mekanisme, jenis, stok${kolom})
        VALUES (1, 1, 'Seminar Kit Basic', 'paket', 'TIERED', 'GOODS', 3${nilai}),
               (1, 1, 'Seminar Kit Basic', 'paket', 'TIERED', 'GOODS', 4${nilai}),
               (1, 2, 'Nasi Box Ayam', 'box', 'TIERED', 'GOODS', 9${nilai});
    `);
    if (lama) await migrateDatabase(db);
    db.exec(SEED_SQL);
    db.exec(SEED_SQL);

    const label = lama ? "database lama" : "database baru";
    const kembar = db.prepare("SELECT transaction_type AS t, stok FROM products WHERE nama = 'Seminar Kit Basic' ORDER BY product_id").all().map((r) => ({ ...r }));
    assert.deepEqual(kembar, lama ? [{ t: null, stok: 3 }, { t: null, stok: 4 }] : [{ t: "PURCHASE", stok: 3 }, { t: "PURCHASE", stok: 4 }], label);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM products WHERE nama = 'Seminar Kit Basic'").get().n, 2, label);
    assert.equal(
      db.prepare("SELECT COUNT(*) AS n FROM price_tiers WHERE product_id IN (SELECT product_id FROM products WHERE nama = 'Seminar Kit Basic')").get().n,
      0,
      label
    );
    // produk tunggal pada vendor yang sama tetap diproses seperti biasa
    assert.equal(db.prepare("SELECT transaction_type AS t FROM products WHERE nama = 'Nasi Box Ayam'").get().t, "PURCHASE", label);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM price_tiers WHERE product_id = 3").get().n, 2, label);
  }
});

// ---------- seed tidak menimpa konfigurasi harga yang sudah ada ----------

for (const lama of [true, false]) {
  test(`seed tidak menambah tier bawaan pada produk demo yang sudah punya tier (${lama ? "database lama" : "database baru"})`, async (t) => {
    const db = lama ? dbLama(t) : await dbBaru(t);
    db.exec(`
      INSERT INTO users (nama, email, password_hash, role) VALUES
        ('Vendor Demo', 'vendor.verified@example.com', 'h', 'VENDOR');
      INSERT INTO categories (nama) VALUES ('Seminar Kit'), ('Konsumsi'), ('Dokumentasi');
      INSERT INTO vendors (user_id, nama_vendor, status_verifikasi) VALUES (1, 'CV Maju Bersama', 'VERIFIED');
    `);
    const kolom = lama ? "" : ", transaction_type, is_active, moderation_status";
    const nilai = lama ? "" : ", 'PURCHASE', 0, 'REVIEW_REQUIRED'";
    db.exec(`
      INSERT INTO products (vendor_id, category_id, nama, satuan, mekanisme, jenis, stok${kolom})
        VALUES (1, 1, 'Seminar Kit Basic', 'paket', 'TIERED', 'GOODS', 3${nilai}),
               (1, 2, 'Nasi Box Ayam', 'box', 'TIERED', 'GOODS', 9${nilai});
      -- Seminar Kit Basic: satu tier tanpa batas atas yang diatur vendor
      INSERT INTO price_tiers (product_id, min_qty, max_qty, harga_satuan) VALUES (1, 1, NULL, 19000);
    `);
    if (lama) await migrateDatabase(db);

    db.exec(SEED_SQL);
    db.exec(SEED_SQL);

    const label = lama ? "database lama" : "database baru";
    const tier = (id) =>
      db.prepare("SELECT min_qty, max_qty, harga_satuan FROM price_tiers WHERE product_id = ? ORDER BY min_qty").all(id).map((r) => ({ ...r }));
    // konfigurasi yang sudah ada dipertahankan persis, tanpa tumpang tindih
    assert.deepEqual(tier(1), [{ min_qty: 1, max_qty: null, harga_satuan: 19000 }], label);
    // produk demo lain yang belum punya tier tetap mendapat tier bawaan
    assert.deepEqual(tier(2), [{ min_qty: 20, max_qty: 99, harga_satuan: 25000 }, { min_qty: 100, max_qty: null, harga_satuan: 22000 }], label);
  });
}

test("seed tidak melengkapi tier parsial yang sudah ada", async (t) => {
  const db = await dbBaru(t);
  db.exec(`
    INSERT INTO users (nama, email, password_hash, role) VALUES
      ('Vendor Demo', 'vendor.verified@example.com', 'h', 'VENDOR');
    INSERT INTO categories (nama) VALUES ('Seminar Kit'), ('Konsumsi'), ('Dokumentasi');
    INSERT INTO vendors (user_id, nama_vendor, status_verifikasi) VALUES (1, 'CV Maju Bersama', 'VERIFIED');
    INSERT INTO products (vendor_id, category_id, nama, satuan, mekanisme, jenis, transaction_type, stok, is_active, moderation_status)
      VALUES (1, 1, 'Seminar Kit Basic', 'paket', 'TIERED', 'GOODS', 'PURCHASE', 3, 0, 'REVIEW_REQUIRED');
    INSERT INTO price_tiers (product_id, min_qty, max_qty, harga_satuan) VALUES (1, 100, NULL, 12345);
  `);
  db.exec(SEED_SQL);
  assert.deepEqual(
    db.prepare("SELECT min_qty, harga_satuan FROM price_tiers WHERE product_id = 1").all().map((r) => ({ ...r })),
    [{ min_qty: 100, harga_satuan: 12345 }]
  );
});

// ---------- seed RENTAL ----------

async function siapkanVendorSeed(t, lama) {
  const db = lama ? dbLama(t) : await dbBaru(t);
  db.exec(`
    INSERT INTO users (nama, email, password_hash, role) VALUES
      ('Demo', 'vendor.verified@example.com', 'hash-uji', 'VENDOR'),
      ('Vendor Lain', 'vendor.lain@example.com', 'hash-uji', 'VENDOR');
    INSERT INTO vendors (user_id, nama_vendor, status_verifikasi) VALUES
      (1, 'Vendor Demo', 'VERIFIED'), (2, 'Vendor Lain', 'VERIFIED');
    INSERT INTO categories (nama) VALUES ('Sewa Alat');
  `);
  return db;
}

function tierProduk(db, productId) {
  return db.prepare(
    "SELECT min_qty, max_qty, harga_satuan FROM price_tiers WHERE product_id = ? ORDER BY min_qty"
  ).all(productId).map((row) => ({ ...row }));
}

for (const [label, lama] of [["database baru", false], ["database hasil migrasi", true]]) {
  test(`${label}: seed membuat RENTAL dengan harga per hari dan mengabaikan nama vendor lain`, async (t) => {
    const db = await siapkanVendorSeed(t, lama);
    if (lama) {
      db.exec(`
        INSERT INTO products (vendor_id, category_id, nama, satuan, mekanisme, jenis, stok)
        VALUES (2, 1, 'Sewa Sound System', 'unit', 'TIERED', 'GOODS', 3);
      `);
      await migrateDatabase(db);
    } else {
      db.exec(`
        INSERT INTO products (vendor_id, category_id, nama, satuan, mekanisme, jenis, stok,
                              transaction_type, rental_price_unit, is_active, moderation_status)
        VALUES (2, 1, 'Sewa Sound System', 'unit', 'TIERED', 'GOODS', 3, 'RENTAL', 'DAY', 0, 'REVIEW_REQUIRED');
      `);
    }
    const sewa = db.prepare(`
      SELECT product_id, vendor_id, category_id, satuan, jenis, mekanisme, stok,
             transaction_type, rental_price_unit, min_order, harga_mulai
      FROM products WHERE nama = 'Sewa Sound System' ORDER BY product_id
    `);
    const sebelum = sewa.get();
    db.exec(SEED_SQL);
    const pertama = sewa.all();
    db.exec(SEED_SQL);

    assert.deepEqual(sewa.all(), pertama);
    const [lain, demo] = pertama;
    assert.equal(pertama.length, 2);
    assert.deepEqual(lain, sebelum);
    assert.deepEqual(tierProduk(db, lain.product_id), []);
    assert.deepEqual({ ...demo }, {
      product_id: demo.product_id, vendor_id: 1, category_id: 1,
      satuan: "unit", jenis: "GOODS", mekanisme: "TIERED", stok: 10,
      transaction_type: "RENTAL", rental_price_unit: "DAY", min_order: 1, harga_mulai: 150000,
    });
    assert.deepEqual(tierProduk(db, demo.product_id), [
      { min_qty: 1, max_qty: 4, harga_satuan: 150000 },
      { min_qty: 5, max_qty: null, harga_satuan: 135000 },
    ]);
    assert.equal(db.prepare("PRAGMA user_version").get().user_version, LATEST_VERSION);
    assert.equal(db.prepare("PRAGMA foreign_keys").get().foreign_keys, 1);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  });
}

test("seed RENTAL mempertahankan produk lama bertipe NULL walaupun namanya cocok", async (t) => {
  const db = await siapkanVendorSeed(t, true);
  db.exec(`
    INSERT INTO products (vendor_id, category_id, nama, satuan, mekanisme, jenis, stok)
    VALUES (1, 1, 'Sewa Sound System', 'unit', 'TIERED', 'GOODS', 3);
  `);
  await migrateDatabase(db);
  const produk = db.prepare("SELECT product_id, stok, transaction_type FROM products WHERE nama = ?");
  const sebelum = produk.all("Sewa Sound System");
  db.exec(SEED_SQL);
  db.exec(SEED_SQL);
  assert.equal(sebelum.length, 1);
  assert.equal(sebelum[0].transaction_type, null);
  assert.deepEqual(produk.all("Sewa Sound System"), sebelum);
  assert.deepEqual(tierProduk(db, sebelum[0].product_id), []);
});

for (const [label, tipe, mekanisme, rentalUnit, stok, kembar, tierAwal] of [
  ["nama kembar", "RENTAL", "TIERED", "DAY", 8, true, []],
  ["RENTAL RFQ", "RENTAL", "RFQ", "DAY", 8, false, []],
  ["PURCHASE TIERED", "PURCHASE", "TIERED", null, 8, false, []],
  ["SERVICE TIERED", "SERVICE", "TIERED", null, null, false, []],
  ["tier kustom", "RENTAL", "TIERED", "DAY", 8, false, [{ min_qty: 1, max_qty: null, harga_satuan: 123456 }]],
  ["tier parsial", "RENTAL", "TIERED", "DAY", 8, false, [{ min_qty: 2, max_qty: 3, harga_satuan: 123456 }]],
]) {
  test(`seed RENTAL mempertahankan data demo yang sudah ada (${label})`, async (t) => {
    const db = await siapkanVendorSeed(t, false);
    const insert = db.prepare(`
      INSERT INTO products (vendor_id, category_id, nama, satuan, mekanisme, jenis, stok,
                            transaction_type, rental_price_unit, is_active, moderation_status)
      VALUES (1, 1, 'Sewa Sound System', 'unit', ?, ?, ?, ?, ?, 0, 'REVIEW_REQUIRED')
    `);
    const jenis = tipe === "SERVICE" ? "SERVICE" : "GOODS";
    const id = Number(insert.run(mekanisme, jenis, stok, tipe, rentalUnit).lastInsertRowid);
    if (kembar) insert.run(mekanisme, jenis, stok, tipe, rentalUnit);
    for (const { min_qty, max_qty, harga_satuan } of tierAwal) {
      db.prepare(
        "INSERT INTO price_tiers (product_id, min_qty, max_qty, harga_satuan) VALUES (?, ?, ?, ?)"
      ).run(id, min_qty, max_qty, harga_satuan);
    }
    const produk = db.prepare(`
      SELECT product_id, jenis, mekanisme, stok, transaction_type, rental_price_unit, harga_mulai
      FROM products WHERE nama = 'Sewa Sound System' ORDER BY product_id
    `);
    const sebelum = produk.all();

    db.exec(SEED_SQL);
    db.exec(SEED_SQL);
    assert.deepEqual(produk.all(), sebelum);
    for (const row of sebelum) assert.deepEqual(tierProduk(db, row.product_id), tierAwal);
  });
}

test("seed PURCHASE tidak menaruh tier TIERED pada produk demo RFQ", async (t) => {
  const db = await siapkanVendorSeed(t, false);
  const { lastInsertRowid } = db.prepare(`
    INSERT INTO products (vendor_id, category_id, nama, satuan, mekanisme, jenis, stok, transaction_type, moderation_status)
    VALUES (1, 1, 'Seminar Kit Basic', 'paket', 'RFQ', 'GOODS', 8, 'PURCHASE', 'UNLOCKED')
  `).run();

  db.exec(SEED_SQL);
  db.exec(SEED_SQL);
  assert.deepEqual(tierProduk(db, lastInsertRowid), []);
  assert.equal(db.prepare("SELECT mekanisme FROM products WHERE product_id = ?").get(lastInsertRowid).mekanisme, "RFQ");
});
