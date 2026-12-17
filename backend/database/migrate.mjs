import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync, backup } from "node:sqlite";
import { createTransactionRunner } from "./transaction.mjs";

function bacaBerkas(nama) {
  return readFileSync(fileURLToPath(new URL(nama, import.meta.url)), "utf8");
}

// Daftar migrasi berurutan. Versi harus 1, 2, 3, ... tanpa lompatan.
// Struktur akhir semua migrasi harus sama dengan schema.sql (dijaga oleh tes).
export const MIGRATIONS = Object.freeze([
  Object.freeze({
    version: 1,
    nama: "tipe-transaksi",
    sql: bacaBerkas("./migrations/001-tipe-transaksi.sql"),
  }),
  Object.freeze({
    version: 2,
    nama: "vendor-review-revision",
    sql: bacaBerkas("./migrations/002-vendor-review-revision.sql"),
  }),
  Object.freeze({
    version: 3,
    nama: "product-moderation-audit",
    sql: bacaBerkas("./migrations/003-product-moderation-audit.sql"),
  }),
]);

export const LATEST_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;

function periksaDaftar(migrations) {
  migrations.forEach((m, i) => {
    if (m.version !== i + 1 || typeof m.sql !== "string") {
      throw new Error("Daftar migrasi harus berurutan mulai dari versi 1");
    }
  });
}

function versiDatabase(db) {
  return Number(db.prepare("PRAGMA user_version").get().user_version);
}

function jumlahTabel(db) {
  return db
    .prepare(
      "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
    )
    .get().n;
}

function jalurCadangan(lokasi, versi, waktu, folder) {
  const stempel = waktu.toISOString().replace(/[-:]|\.\d{3}/g, "");
  const nama = `${basename(lokasi, extname(lokasi))}.pra-migrasi-v${versi}-${stempel}.db`;
  return join(folder ?? dirname(lokasi), nama);
}

// Cadangan memakai backup() bawaan SQLite, jadi konsisten walau database
// memakai WAL dan sedang dibuka. File cadangan tidak pernah ditimpa.
async function buatCadangan(db, versi, { backupDir, waktu }) {
  const lokasi = db.location();
  if (!lokasi) return null; // database di memori tidak punya berkas
  const tujuan = jalurCadangan(lokasi, versi, waktu(), backupDir);
  if (existsSync(tujuan)) {
    throw new Error("Berkas cadangan sudah ada, migrasi dibatalkan");
  }
  await backup(db, tujuan);

  const salinan = new DatabaseSync(tujuan);
  try {
    const cek = salinan.prepare("PRAGMA quick_check").get().quick_check;
    if (cek !== "ok" || versiDatabase(salinan) !== versi) {
      throw new Error("Cadangan tidak lolos pemeriksaan, migrasi dibatalkan");
    }
  } finally {
    salinan.close();
  }
  return tujuan;
}

/**
 * Membuat database baru dari schema.sql, atau menaikkan database lama lewat
 * migrasi bertahap. Aman dijalankan berulang.
 *
 * - Database kosong: schema.sql dijalankan lalu user_version diset ke versi terbaru.
 * - Database lama: cadangan dibuat dulu, lalu tiap migrasi berjalan dalam satu
 *   transaksi bersama kenaikan user_version. Gagal berarti rollback penuh.
 * - Database yang versinya lebih baru dari kode ditolak.
 * Tidak pernah menghapus atau mereset data.
 */
export async function migrateDatabase(db, opsi = {}) {
  const {
    migrations = MIGRATIONS,
    schemaSql = bacaBerkas("./schema.sql"),
    backupDir,
    waktu = () => new Date(),
  } = opsi;
  periksaDaftar(migrations);

  const terbaru = migrations[migrations.length - 1].version;
  const dari = versiDatabase(db);
  const jalankan = createTransactionRunner(db);

  if (dari > terbaru) {
    throw new Error(
      `Database versi ${dari} lebih baru dari kode (versi ${terbaru}). Perbarui kode dulu.`
    );
  }

  if (dari === 0 && jumlahTabel(db) === 0) {
    jalankan(() => {
      db.exec(schemaSql);
      db.exec(`PRAGMA user_version = ${terbaru}`);
    });
    return { dari: 0, ke: terbaru, dibuat: true, backupPath: null };
  }

  if (dari === terbaru) {
    return { dari, ke: dari, dibuat: false, backupPath: null };
  }

  const backupPath = await buatCadangan(db, dari, { backupDir, waktu });

  for (const migrasi of migrations.filter((m) => m.version > dari)) {
    jalankan(() => {
      db.exec(migrasi.sql);
      db.exec(`PRAGMA user_version = ${migrasi.version}`);
      if (db.prepare("PRAGMA foreign_key_check").all().length > 0) {
        throw new Error(`Migrasi ${migrasi.version} merusak foreign key`);
      }
    });
  }

  return { dari, ke: terbaru, dibuat: false, backupPath };
}
