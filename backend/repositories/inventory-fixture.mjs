// Pembantu tes inventori. Bukan berkas tes (namanya tidak berakhiran .test.mjs).
import { createTransactionRunner } from "../database/transaction.mjs";
import {
  JENIS_DB_V2 as JENIS_DB,
  siapkanDasar,
  tambahKategori,
  tambahProduk,
  tambahProdukLama,
  tambahUser,
  tambahVendor,
} from "./katalog-fixture.mjs";

export { JENIS_DB, siapkanDasar, tambahKategori, tambahProduk, tambahProdukLama, tambahUser, tambahVendor };

let nomor = 0;
const unik = (awalan) => `${awalan}-${++nomor}`;

const HARI_MS = 86_400_000;
const hariAntara = (mulai, akhir) =>
  (Date.parse(`${akhir}T00:00:00Z`) - Date.parse(`${mulai}T00:00:00Z`)) / HARI_MS;

// Meniru guard CP04: lolos hanya di dalam transaksi tulis milik runner pada koneksi ini.
// `db.isTransaction` saja tidak cukup karena BEGIN manual juga membuatnya true.
export function buatGuardTulis(db) {
  const jalankan = createTransactionRunner(db);
  let dalamRunner = false;
  return {
    tulis(callback) {
      return jalankan(() => {
        dalamRunner = true;
        try {
          return callback();
        } finally {
          dalamRunner = false;
        }
      });
    },
    guard() {
      if (!dalamRunner || !db.isTransaction) {
        throw new Error("Bukan transaksi tulis CP04");
      }
    },
  };
}

// Satu order = satu daftar pengadaan baru + satu baris orders (UNIQUE list_id + vendor_id).
export function tambahOrder(db, { vendorId, status = "PENDING", dihapus = false }) {
  const pembeli = tambahUser(db, { role: "STUDENT" });
  const listId = Number(
    db
      .prepare("INSERT INTO procurement_lists (user_id, nama_event) VALUES (?, ?)")
      .run(pembeli, unik("Event")).lastInsertRowid
  );
  return Number(
    db
      .prepare(
        `INSERT INTO orders (list_id, vendor_id, kode_order, status, deleted_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(listId, vendorId, unik("ORD"), status, dihapus ? "2026-12-02T00:00:00Z" : null)
      .lastInsertRowid
  );
}

// Item PURCHASE (stock_state NOT_APPLIED) atau RENTAL (butuh mulai dan akhir).
export function tambahItem(db, { orderId, productId, qty = 1, tipe, mulai, akhir, stockState }) {
  const rental = tipe === "RENTAL";
  return Number(
    db
      .prepare(
        `INSERT INTO order_items
           (order_id, product_id, qty, nama_produk_snapshot, satuan_snapshot, mekanisme_snapshot,
            rental_start_date, rental_end_date, rental_days, stock_state,
            rental_price_unit_snapshot, transaction_type_snapshot)
         VALUES (?, ?, ?, 'Snapshot', 'unit', 'TIERED', ?, ?, ?, ?, ?, ?)`
      )
      .run(
        orderId,
        productId,
        qty,
        rental ? mulai : null,
        rental ? akhir : null,
        rental ? hariAntara(mulai, akhir) : null,
        rental ? null : (stockState ?? "NOT_APPLIED"),
        rental ? "DAY" : null,
        tipe
      ).lastInsertRowid
  );
}

// Pintasan: booking RENTAL pada produk, dalam order baru berstatus tertentu.
export function tambahBooking(db, { vendorId, productId, mulai, akhir, qty = 1, status = "CONFIRMED", dihapus = false }) {
  const orderId = tambahOrder(db, { vendorId, status, dihapus });
  return { orderId, itemId: tambahItem(db, { orderId, productId, qty, tipe: "RENTAL", mulai, akhir }) };
}

export function totalPerubahan(db) {
  return Number(db.prepare("SELECT total_changes() AS n").get().n);
}
