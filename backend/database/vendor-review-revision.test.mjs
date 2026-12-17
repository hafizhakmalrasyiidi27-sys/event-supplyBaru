import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { MIGRATIONS, migrateDatabase } from "./migrate.mjs";

const schemaV0 = readFileSync(new URL("./test-fixtures/schema-v0.sql", import.meta.url), "utf8");
const versi = db => db.prepare("PRAGMA user_version").get().user_version;
const vendor = (db, id = 1) => db.prepare("SELECT * FROM vendors WHERE vendor_id = ?").get(id);
const jaminIntegritas = db => {
  assert.equal(db.prepare("PRAGMA foreign_keys").get().foreign_keys, 1);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
};

function isiVendor(db) {
  db.exec(`
    INSERT INTO users (nama, email, password_hash, role) VALUES
      ('Pemilik', 'owner@example.invalid', 'fixture', 'VENDOR'),
      ('Admin', 'admin@example.invalid', 'fixture', 'ADMIN'),
      ('Lain', 'other@example.invalid', 'fixture', 'VENDOR'),
      ('Admin Lain', 'second-admin@example.invalid', 'fixture', 'ADMIN');
    INSERT INTO vendors (user_id, nama_vendor, alamat, deskripsi, status_verifikasi,
                         bukti_supplier, verified_by, verified_at) VALUES
      (1, 'Toko', 'Alamat', NULL, 'VERIFIED', 'Bukti-A', 2, '2026-12-16T10:00:00Z');
  `);
}

async function siapkan(db, jalur) {
  if (jalur === "fresh") {
    await migrateDatabase(db);
    isiVendor(db);
    return;
  }
  db.exec(schemaV0);
  isiVendor(db);
  if (jalur === "v1") await migrateDatabase(db, { migrations: MIGRATIONS.slice(0, 1) });
  const sebelum = vendor(db);
  assert.equal(Object.hasOwn(sebelum, "review_revision"), false);
  const hasil = await migrateDatabase(db);
  assert.equal(hasil.dari, jalur === "v1" ? 1 : 0);
  assert.deepEqual({ ...vendor(db) }, { ...sebelum, review_revision: 1 });
}

for (const jalur of ["fresh", "v1", "v0"]) {
  test(`AV39 ${jalur}: struktur, default, FK, dan migrasi ulang`, async (t) => {
    const db = new DatabaseSync(":memory:");
    t.after(() => db.close());
    await siapkan(db, jalur);
    assert.equal(versi(db), MIGRATIONS.length);
    const { type, notnull, dflt_value } = db.prepare(
      "SELECT type, [notnull], dflt_value FROM pragma_table_info('vendors') WHERE name = 'review_revision'"
    ).get();
    assert.deepEqual({ type, notnull, dflt_value }, { type: "INTEGER", notnull: 1, dflt_value: "1" });
    assert.equal(vendor(db).review_revision, 1);
    db.exec("UPDATE vendors SET deskripsi = 'baru' WHERE vendor_id = 1");
    assert.equal(vendor(db).review_revision, 2);
    assert.throws(() => db.exec("UPDATE vendors SET verified_by = 999 WHERE vendor_id = 1"), /FOREIGN KEY/);
    assert.equal(vendor(db).review_revision, 2);
    assert.equal(vendor(db).verified_by, 2);
    assert.throws(() => db.exec("DELETE FROM users WHERE user_id = 1"), /FOREIGN KEY/);
    assert.deepEqual(await migrateDatabase(db), { dari: MIGRATIONS.length, ke: MIGRATIONS.length, dibuat: false, backupPath: null });
    assert.equal(vendor(db).review_revision, 2);
    jaminIntegritas(db);
  });
}

test("AV39 v2 gagal: kolom, seluruh trigger, data dan user_version rollback", async (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(schemaV0);
  isiVendor(db);
  const [v1, v2] = MIGRATIONS;
  await migrateDatabase(db, { migrations: [v1] });
  const sebelum = vendor(db);
  const struktur = db.prepare("SELECT name, sql FROM sqlite_schema ORDER BY name");
  const strukturSebelum = struktur.all();
  const gagal = { ...v2, sql: v2.sql + "\nUPDATE vendors SET deskripsi = 'gagal';\nSELECT * FROM tidak_ada;" };
  await assert.rejects(migrateDatabase(db, { migrations: [v1, gagal] }), /no such table/);
  assert.equal(versi(db), 1);
  assert.deepEqual(struktur.all(), strukturSebelum);
  assert.deepEqual(vendor(db), sebelum);
  await migrateDatabase(db);
  assert.deepEqual({ ...vendor(db) }, { ...sebelum, review_revision: 1 });
  jaminIntegritas(db);
});

test("AV39 backup file v1 mempertahankan data dan versi lama", async () => {
  const folder = mkdtempSync(join(tmpdir(), "es-av39-backup-"));
  let db;
  let backup;
  try {
    db = new DatabaseSync(join(folder, "test.db"));
    db.exec(schemaV0);
    isiVendor(db);
    const [v1] = MIGRATIONS;
    await migrateDatabase(db, { migrations: [v1] });
    const sebelum = vendor(db);
    const hasil = await migrateDatabase(db);
    assert.equal(hasil.dari, 1);
    assert.equal(hasil.ke, MIGRATIONS.length);
    assert.ok(hasil.backupPath);
    backup = new DatabaseSync(hasil.backupPath, { readOnly: true });
    assert.equal(versi(backup), 1);
    assert.deepEqual(vendor(backup), sebelum);
    assert.deepEqual({ ...vendor(db) }, { ...sebelum, review_revision: 1 });
    assert.equal((await migrateDatabase(db)).backupPath, null);
    jaminIntegritas(db);
  } finally {
    backup?.close();
    db?.close();
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

async function fresh(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  await siapkan(db, "fresh");
  return db;
}

for (const recursive of [0, 1]) {
  test(`AV39 recursive_triggers=${recursive}: semua field vendor, NULL, no-op dan ABA`, async (t) => {
    const db = await fresh(t);
    db.exec(`PRAGMA recursive_triggers = ${recursive}`);
    const perubahan = [
      ["nama_vendor", "toko"], ["alamat", null], ["deskripsi", ""],
      ["bukti_supplier", "bukti-A"], ["status_verifikasi", "PENDING"],
      ["verified_by", 4], ["verified_at", null], ["user_id", 3],
    ];
    for (const [kolom, baru] of perubahan) {
      const sebelum = vendor(db);
      const ubah = db.prepare(`UPDATE vendors SET ${kolom} = ? WHERE vendor_id = 1`);
      ubah.run(baru);
      assert.equal(vendor(db).review_revision, sebelum.review_revision + 1, kolom);
      ubah.run(baru);
      assert.equal(vendor(db).review_revision, sebelum.review_revision + 1, `no-op ${kolom}`);
      ubah.run(sebelum[kolom]);
      assert.deepEqual({ ...vendor(db) }, { ...sebelum, review_revision: sebelum.review_revision + 2 }, kolom);
    }
    const revisi = vendor(db).review_revision;
    db.exec(`UPDATE vendors SET nama_vendor = 'Toko baru', alamat = 'Alamat baru',
      status_verifikasi = 'PENDING', verified_by = NULL, verified_at = NULL WHERE vendor_id = 1`);
    assert.equal(vendor(db).review_revision, revisi + 1);
    jaminIntegritas(db);
  });

  test(`AV39 recursive_triggers=${recursive}: owner binary NOCASE, no-op, reassignment dan ABA`, async (t) => {
    const db = await fresh(t);
    db.exec(`PRAGMA recursive_triggers = ${recursive}`);
    const perjalanan = [
      ["role", "VENDOR", "STUDENT"], ["status_akun", "ACTIVE", "SUSPENDED"],
      ["nama", "Pemilik", "pemilik"], ["email", "owner@example.invalid", "Owner@example.invalid"],
      ["no_hp", null, ""],
    ];
    for (const [field, lama, baru] of perjalanan) {
      const { review_revision: awal } = vendor(db);
      const ubah = db.prepare(`UPDATE users SET ${field} = ? WHERE user_id = 1`);
      ubah.run(baru);
      assert.equal(vendor(db).review_revision, awal + 1, field);
      ubah.run(baru);
      assert.equal(vendor(db).review_revision, awal + 1, `no-op ${field}`);
      ubah.run(lama);
      assert.equal(vendor(db).review_revision, awal + 2, field);
    }
    const sebelum = vendor(db).review_revision;
    db.exec("UPDATE users SET last_login_at = '2026-12-16T10:00:00Z', password_hash = 'fixture-baru' WHERE user_id = 1");
    db.exec("UPDATE users SET nama = 'Admin Baru' WHERE user_id = 2");
    assert.equal(vendor(db).review_revision, sebelum);
    db.exec("UPDATE vendors SET user_id = 3 WHERE vendor_id = 1");
    db.exec("UPDATE users SET nama = 'Pemilik Lama' WHERE user_id = 1");
    assert.equal(vendor(db).review_revision, sebelum + 1);
    db.exec("UPDATE users SET nama = 'Pemilik Baru', no_hp = '0123' WHERE user_id = 3");
    assert.equal(vendor(db).review_revision, sebelum + 2);
    jaminIntegritas(db);
  });
}

test("AV39 menolak reset, lompatan, tipe/rentang tidak sah dan REPLACE pada identitas aktif", async (t) => {
  const db = await fresh(t);
  db.exec("UPDATE vendors SET alamat = NULL WHERE vendor_id = 1");
  const sebelum = vendor(db);
  for (const revision of [1, 4, 2.5, 0, -1, null, "bukan integer", 9007199254740992, new Uint8Array([1])]) {
    assert.throws(() => db.prepare("UPDATE OR IGNORE vendors SET review_revision = ?").run(revision), /AV39/);
    assert.deepEqual(vendor(db), sebelum);
  }
  assert.throws(() => db.exec("INSERT INTO vendors (user_id, nama_vendor, review_revision) VALUES (3, 'Toko lain', 2)"), /AV39/);
  assert.throws(() => db.exec("INSERT OR REPLACE INTO vendors (vendor_id, user_id, nama_vendor) VALUES (1, 1, 'Reset')"), /AV39/);
  assert.throws(() => db.exec("UPDATE vendors SET rowid = 10 WHERE vendor_id = 1"), /AV39/);
  assert.throws(() => db.exec(`INSERT OR REPLACE INTO users (user_id, nama, email, password_hash, role)
    VALUES (1, 'Reset', 'reset@example.invalid', 'fixture', 'VENDOR')`), /AV39/);
  assert.throws(() => db.exec("UPDATE OR REPLACE users SET rowid = 1 WHERE user_id = 3"), /AV39/);
  assert.deepEqual(vendor(db), sebelum);

  // Jalur internal trigger dan SQL administratif berbagi aturan maju tepat satu.
  db.exec("UPDATE vendors SET review_revision = review_revision + 1, deskripsi = 'Baru'");
  assert.equal(vendor(db).review_revision, sebelum.review_revision + 1);
});

test("AV39 ID vendor yang dihapus tidak dapat dipakai ulang; AUTOINCREMENT tetap berjalan", async (t) => {
  const db = await fresh(t);
  db.exec("DELETE FROM vendors WHERE vendor_id = 1");
  assert.throws(() => db.exec("INSERT INTO vendors (vendor_id, user_id, nama_vendor) VALUES (1, 1, 'Reuse')"), /AV39/);
  assert.throws(() => db.exec("INSERT INTO vendors (vendor_id, user_id, nama_vendor) VALUES (-1, 1, 'Invalid')"), /AV39/);
  const sisip = db.prepare("INSERT INTO vendors (user_id, nama_vendor) VALUES (1, 'Baru')").run();
  assert.ok(sisip.lastInsertRowid > 1);
  assert.equal(vendor(db, Number(sisip.lastInsertRowid)).review_revision, 1);
});

test("AV39 rollback transaksi memulihkan vendor, owner dan revisi", async (t) => {
  const db = await fresh(t);
  const sebelum = vendor(db);
  db.exec("BEGIN IMMEDIATE");
  db.exec("UPDATE vendors SET bukti_supplier = 'Bukti-B'");
  db.exec("UPDATE users SET status_akun = 'SUSPENDED' WHERE user_id = 1");
  assert.equal(vendor(db).review_revision, sebelum.review_revision + 2);
  db.exec("ROLLBACK");
  assert.deepEqual(vendor(db), sebelum);
  assert.equal(db.prepare("SELECT status_akun FROM users WHERE user_id = 1").get().status_akun, "ACTIVE");
});

test("AV39 batas aman: overflow membatalkan statement vendor/owner bahkan dengan OR IGNORE", async (t) => {
  const db = await fresh(t);
  const nama = "trg_vendors_review_update_guard";
  const { sql } = db.prepare("SELECT sql FROM sqlite_schema WHERE name = ?").get(nama);
  // Injeksi nilai batas hanya di fixture. CHECK kolom tetap berlaku.
  db.exec(`DROP TRIGGER ${nama}`);
  for (const invalid of [0, null, 1.5, 9007199254740992]) {
    assert.throws(() => db.prepare("UPDATE vendors SET review_revision = ?").run(invalid), /constraint failed/i);
  }
  db.exec("UPDATE vendors SET review_revision = 9007199254740990");
  db.exec(sql);
  db.exec("UPDATE vendors SET bukti_supplier = 'Terakhir'");
  const sebelum = vendor(db);
  assert.equal(sebelum.review_revision, Number.MAX_SAFE_INTEGER);
  db.exec("UPDATE vendors SET alamat = alamat");
  assert.throws(() => db.exec("UPDATE OR IGNORE vendors SET alamat = 'Overflow'"), /AV39/);
  assert.throws(() => db.exec("UPDATE OR IGNORE users SET status_akun = 'SUSPENDED' WHERE user_id = 1"), /AV39/);
  assert.deepEqual(vendor(db), sebelum);
  assert.equal(db.prepare("SELECT status_akun FROM users WHERE user_id = 1").get().status_akun, "ACTIVE");
});

test("AV39 WAL: writer kedua baru bisa masuk setelah commit; revisi lama tidak dapat menyetujui bukti ABA", async () => {
  const folder = mkdtempSync(join(tmpdir(), "es-av39-"));
  const path = join(folder, "test.db");
  let a;
  let b;
  try {
    a = new DatabaseSync(path);
    assert.equal(a.prepare("PRAGMA journal_mode = WAL").get().journal_mode, "wal");
    await siapkan(a, "fresh");
    b = new DatabaseSync(path);
    b.exec("PRAGMA busy_timeout = 0");
    const awal = vendor(b);
    a.exec("BEGIN IMMEDIATE");
    a.exec("UPDATE vendors SET bukti_supplier = 'Bukti-B'");
    assert.equal(vendor(b).bukti_supplier, awal.bukti_supplier);
    assert.throws(() => b.exec("BEGIN IMMEDIATE"), error => error.errcode === 5);
    a.exec("COMMIT");
    b.exec("BEGIN IMMEDIATE");
    b.prepare("UPDATE vendors SET bukti_supplier = ?").run(awal.bukti_supplier);
    b.exec("COMMIT");
    assert.deepEqual({ ...vendor(a) }, { ...awal, review_revision: awal.review_revision + 2 });

    // Contoh predicate database untuk kontrak If-Match, bukan service HTTP.
    a.exec("BEGIN IMMEDIATE");
    const aksi = a.prepare("UPDATE vendors SET status_verifikasi = 'REJECTED' WHERE vendor_id = ? AND review_revision = ?");
    assert.equal(aksi.run(1, awal.review_revision).changes, 0);
    assert.equal(aksi.run(1, awal.review_revision + 2).changes, 1);
    a.exec("COMMIT");
    assert.equal(vendor(a).review_revision, awal.review_revision + 3);
  } finally {
    b?.close();
    a?.close();
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
