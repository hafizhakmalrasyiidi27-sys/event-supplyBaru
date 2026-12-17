import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { inspect } from "node:util";

import { migrateDatabase } from "../database/migrate.mjs";
import { createInventoryRepository, InventoryDataError } from "./inventory.mjs";
import {
  buatGuardTulis,
  JENIS_DB,
  siapkanDasar,
  tambahBooking,
  tambahItem,
  tambahKategori,
  tambahOrder,
  tambahProduk,
  tambahProdukLama,
  tambahVendor,
  totalPerubahan,
} from "./inventory-fixture.mjs";

const teks = (nilai) => inspect(nilai, { depth: 3 });
const D = (n) => `2026-12-${String(n).padStart(2, "0")}`;
const AS_OF = D(5);
const MAKS_AMAN = Number.MAX_SAFE_INTEGER;
const BIGINT_MAKS_SQLITE = 9223372036854775807n;

// ---------- pembantu ----------

async function siap(buat, t) {
  const db = await buat(t);
  const { vendorId, categoryId } = siapkanDasar(db);
  const tx = buatGuardTulis(db);
  const repo = createInventoryRepository(db, { assertWriteTransaction: tx.guard });
  return {
    db,
    repo,
    tx,
    vendorId,
    categoryId,
    rental: (o = {}) => tambahProduk(db, { vendorId, categoryId, tipe: "RENTAL", stok: 10, ...o }),
    purchase: (o = {}) => tambahProduk(db, { vendorId, categoryId, tipe: "PURCHASE", stok: 10, ...o }),
    booking: (o) => tambahBooking(db, { vendorId, ...o }),
  };
}

function baca(db, productId) {
  return { ...db.prepare("SELECT stok, updated_at FROM products WHERE product_id = ?").get(productId) };
}

function kodeError(kode) {
  return (error) => error instanceof InventoryDataError && error.code === kode;
}

const DATA_INVALID = kodeError("INVENTORY_DATA_INVALID");

// ---------- factory ----------

test("factory menolak koneksi atau guard yang tidak valid", () => {
  const db = new DatabaseSync(":memory:");
  try {
    assert.throws(() => createInventoryRepository(), TypeError);
    assert.throws(() => createInventoryRepository(null, { assertWriteTransaction() {} }), TypeError);
    assert.throws(() => createInventoryRepository(db), TypeError);
    assert.throws(() => createInventoryRepository(db, {}), TypeError);
    assert.throws(() => createInventoryRepository(db, { assertWriteTransaction: "bukan fungsi" }), TypeError);
  } finally {
    db.close();
  }
});

test("factory mengembalikan objek beku dengan tujuh operasi", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const repo = createInventoryRepository(db, { assertWriteTransaction() {} });
    assert.ok(Object.isFrozen(repo));
    assert.deepEqual(Object.keys(repo).sort(), [
      "adjustPurchaseStock",
      "assessRental",
      "changeRentalCapacity",
      "decrementPurchaseStock",
      "findByVendorAndProduct",
      "getRentalPeak",
      "markPurchaseItemDeducted",
    ]);
  } finally {
    db.close();
  }
});

for (const [label, buat] of JENIS_DB) {
  // ---------- findByVendorAndProduct ----------

  test(`${label}: findByVendorAndProduct membaca PURCHASE, RENTAL dan SERVICE`, async (t) => {
    const { db, repo, vendorId, categoryId, purchase, rental } = await siap(buat, t);
    const p = purchase({ stok: 7 });
    const r = rental({ stok: 4 });
    const s = tambahProduk(db, { vendorId, categoryId, tipe: "SERVICE", mekanisme: "RFQ", hargaMulai: null });

    assert.deepEqual(repo.findByVendorAndProduct({ vendorId, productId: p }), {
      productId: p, vendorId, transactionType: "PURCHASE", stock: 7, isActive: true,
    });
    assert.deepEqual(repo.findByVendorAndProduct({ vendorId, productId: r }), {
      productId: r, vendorId, transactionType: "RENTAL", stock: 4, isActive: true,
    });
    assert.deepEqual(repo.findByVendorAndProduct({ vendorId, productId: s }), {
      productId: s, vendorId, transactionType: "SERVICE", stock: null, isActive: true,
    });
  });

  test(`${label}: findByVendorAndProduct mengembalikan objek biasa dan isActive false tetap terbaca`, async (t) => {
    const { repo, vendorId, purchase } = await siap(buat, t);
    const id = purchase({ aktif: 0 });
    const hasil = repo.findByVendorAndProduct({ vendorId, productId: id });
    assert.equal(Object.getPrototypeOf(hasil), Object.prototype);
    assert.equal(hasil.isActive, false);
  });

  test(`${label}: findByVendorAndProduct null untuk vendor lain dan ID yang tidak ada`, async (t) => {
    const { db, repo, vendorId, purchase } = await siap(buat, t);
    const id = purchase();
    const lain = tambahVendor(db, {});
    assert.equal(repo.findByVendorAndProduct({ vendorId: lain, productId: id }), null);
    assert.equal(repo.findByVendorAndProduct({ vendorId, productId: id + 999 }), null);
  });

  test(`${label}: findByVendorAndProduct membaca produk lama bertipe NULL apa adanya`, async (t) => {
    let ids;
    const db = await buat(t, (d) => {
      const vendorId = tambahVendor(d, {});
      const categoryId = tambahKategori(d, "Kategori Lama");
      ids = { vendorId, productId: tambahProdukLama(d, { vendorId, categoryId }) };
    });
    const repo = createInventoryRepository(db, { assertWriteTransaction() {} });
    assert.deepEqual(repo.findByVendorAndProduct(ids), {
      productId: ids.productId, vendorId: ids.vendorId, transactionType: null, stock: 10, isActive: true,
    });
  });

  test(`${label}: findByVendorAndProduct menolak input yang salah bentuk dengan TypeError`, async (t) => {
    const { repo } = await siap(buat, t);
    const salah = [
      undefined, null, "x", [], {},
      { vendorId: 0, productId: 1 }, { vendorId: -1, productId: 1 }, { vendorId: 1.5, productId: 1 },
      { vendorId: "1", productId: 1 }, { vendorId: 1, productId: 0 }, { vendorId: 1, productId: MAKS_AMAN + 1 },
      { vendorId: 1, productId: NaN }, { vendorId: 1n, productId: 1 },
    ];
    for (const input of salah) {
      assert.throws(() => repo.findByVendorAndProduct(input), TypeError, String(teks(input)));
    }
  });

  test(`${label}: findByVendorAndProduct menolak stok di luar rentang aman sebagai data tidak valid`, async (t) => {
    const { db, repo, vendorId, purchase } = await siap(buat, t);
    const id = purchase();
    db.prepare("UPDATE products SET stok = ? WHERE product_id = ?").run(BIGINT_MAKS_SQLITE, id);
    assert.throws(() => repo.findByVendorAndProduct({ vendorId, productId: id }), DATA_INVALID);
  });

  // ---------- guard transaksi tulis ----------

  test(`${label}: semua method tulis menolak jalan di luar transaksi tulis runner dan tidak mengubah data`, async (t) => {
    const { db, repo, vendorId, purchase, rental } = await siap(buat, t);
    const p = purchase();
    const r = rental();
    const sebelum = totalPerubahan(db);
    const panggilan = [
      () => repo.decrementPurchaseStock({ vendorId, productId: p, qty: 1 }),
      () => repo.markPurchaseItemDeducted({ vendorId, productId: p, orderId: 1, orderItemId: 1, expectedQty: 1 }),
      () => repo.adjustPurchaseStock({ vendorId, productId: p, expectedStock: 10, stock: 11 }),
      () => repo.changeRentalCapacity({ vendorId, productId: r, expectedCapacity: 10, newCapacity: 11, asOfDate: AS_OF }),
    ];
    for (const panggil of panggilan) {
      assert.throws(panggil, /Bukan transaksi tulis CP04/);
      // BEGIN manual membuat db.isTransaction true, tetapi bukan runner CP04.
      db.exec("BEGIN IMMEDIATE");
      try {
        assert.throws(panggil, /Bukan transaksi tulis CP04/);
      } finally {
        db.exec("ROLLBACK");
      }
    }
    assert.equal(totalPerubahan(db), sebelum);
    assert.equal(baca(db, p).stok, 10);
    assert.equal(baca(db, r).stok, 10);
  });

  // ---------- decrementPurchaseStock ----------

  test(`${label}: decrementPurchaseStock mengurangi stok tepat qty dan memperbarui updated_at`, async (t) => {
    const { db, repo, tx, vendorId, purchase } = await siap(buat, t);
    const id = purchase({ stok: 10 });
    const awal = baca(db, id);
    assert.equal(tx.tulis(() => repo.decrementPurchaseStock({ vendorId, productId: id, qty: 4 })), 1);
    const akhir = baca(db, id);
    assert.equal(akhir.stok, 6);
    assert.notEqual(akhir.updated_at, awal.updated_at);
  });

  test(`${label}: decrementPurchaseStock boleh menghabiskan stok sampai nol`, async (t) => {
    const { db, repo, tx, vendorId, purchase } = await siap(buat, t);
    const id = purchase({ stok: 5 });
    assert.equal(tx.tulis(() => repo.decrementPurchaseStock({ vendorId, productId: id, qty: 5 })), 1);
    assert.equal(baca(db, id).stok, 0);
  });

  test(`${label}: decrementPurchaseStock mengembalikan 0 tanpa mengubah apa pun jika stok kurang`, async (t) => {
    const { db, repo, tx, vendorId, purchase } = await siap(buat, t);
    const id = purchase({ stok: 3 });
    const awal = baca(db, id);
    assert.equal(tx.tulis(() => repo.decrementPurchaseStock({ vendorId, productId: id, qty: 4 })), 0);
    assert.deepEqual(baca(db, id), awal);
  });

  test(`${label}: decrementPurchaseStock tidak menyentuh RENTAL, SERVICE, vendor lain atau ID tidak ada`, async (t) => {
    const { db, repo, tx, vendorId, categoryId, purchase, rental } = await siap(buat, t);
    const p = purchase({ stok: 10 });
    const r = rental({ stok: 10 });
    const s = tambahProduk(db, { vendorId, categoryId, tipe: "SERVICE", mekanisme: "RFQ", hargaMulai: null });
    const lain = tambahVendor(db, {});
    const sebelum = totalPerubahan(db);
    tx.tulis(() => {
      assert.equal(repo.decrementPurchaseStock({ vendorId, productId: r, qty: 1 }), 0);
      assert.equal(repo.decrementPurchaseStock({ vendorId, productId: s, qty: 1 }), 0);
      assert.equal(repo.decrementPurchaseStock({ vendorId: lain, productId: p, qty: 1 }), 0);
      assert.equal(repo.decrementPurchaseStock({ vendorId, productId: p + 999, qty: 1 }), 0);
    });
    assert.equal(totalPerubahan(db), sebelum);
    assert.equal(baca(db, p).stok, 10);
    assert.equal(baca(db, r).stok, 10);
  });

  test(`${label}: decrementPurchaseStock menolak qty yang salah bentuk dengan TypeError`, async (t) => {
    const { repo, tx, vendorId, purchase } = await siap(buat, t);
    const id = purchase();
    for (const qty of [0, -1, 1.5, "1", null, undefined, NaN, MAKS_AMAN + 1, 1n]) {
      assert.throws(
        () => tx.tulis(() => repo.decrementPurchaseStock({ vendorId, productId: id, qty })),
        TypeError,
        String(qty)
      );
    }
  });

  test(`${label}: dua pengurangan berurutan tidak membuat stok negatif`, async (t) => {
    const { db, repo, tx, vendorId, purchase } = await siap(buat, t);
    const id = purchase({ stok: 5 });
    const hasil = tx.tulis(() => [
      repo.decrementPurchaseStock({ vendorId, productId: id, qty: 3 }),
      repo.decrementPurchaseStock({ vendorId, productId: id, qty: 3 }),
    ]);
    assert.deepEqual(hasil, [1, 0]);
    assert.equal(baca(db, id).stok, 2);
  });

  // ---------- markPurchaseItemDeducted ----------

  async function siapItem(t, o = {}) {
    const ctx = await siap(buat, t);
    const productId = ctx.purchase({ stok: 10 });
    const orderId = tambahOrder(ctx.db, { vendorId: ctx.vendorId, status: o.status ?? "PENDING", dihapus: o.dihapus });
    const orderItemId = tambahItem(ctx.db, { orderId, productId, qty: 3, tipe: "PURCHASE", stockState: o.stockState });
    const masukan = { vendorId: ctx.vendorId, productId, orderId, orderItemId, expectedQty: 3 };
    const keadaan = () => ctx.db.prepare("SELECT stock_state FROM order_items WHERE order_item_id = ?").get(orderItemId).stock_state;
    return { ...ctx, masukan, keadaan };
  }

  test(`${label}: markPurchaseItemDeducted mengubah NOT_APPLIED menjadi DEDUCTED sekali saja`, async (t) => {
    const { repo, tx, masukan, keadaan } = await siapItem(t);
    assert.equal(tx.tulis(() => repo.markPurchaseItemDeducted(masukan)), 1);
    assert.equal(keadaan(), "DEDUCTED");
    assert.equal(tx.tulis(() => repo.markPurchaseItemDeducted(masukan)), 0);
    assert.equal(keadaan(), "DEDUCTED");
  });

  test(`${label}: markPurchaseItemDeducted menolak state selain NOT_APPLIED`, async (t) => {
    for (const stockState of ["DEDUCTED", "RESTORED"]) {
      const { repo, tx, masukan, keadaan } = await siapItem(t, { stockState });
      assert.equal(tx.tulis(() => repo.markPurchaseItemDeducted(masukan)), 0, stockState);
      assert.equal(keadaan(), stockState);
    }
  });

  test(`${label}: markPurchaseItemDeducted menolak qty yang tidak cocok`, async (t) => {
    const { repo, tx, masukan, keadaan } = await siapItem(t);
    assert.equal(tx.tulis(() => repo.markPurchaseItemDeducted({ ...masukan, expectedQty: 2 })), 0);
    assert.equal(keadaan(), "NOT_APPLIED");
  });

  test(`${label}: markPurchaseItemDeducted hanya untuk order PENDING dan belum soft-delete`, async (t) => {
    for (const o of [{ status: "CONFIRMED" }, { status: "CANCELLED" }, { status: "WAITING_QUOTE" }, { dihapus: true }]) {
      const { repo, tx, masukan, keadaan } = await siapItem(t, o);
      assert.equal(tx.tulis(() => repo.markPurchaseItemDeducted(masukan)), 0, teks(o));
      assert.equal(keadaan(), "NOT_APPLIED");
    }
  });

  test(`${label}: markPurchaseItemDeducted menolak vendor, produk atau order yang tidak cocok`, async (t) => {
    const { db, repo, tx, masukan, keadaan, purchase } = await siapItem(t);
    const lain = tambahVendor(db, {});
    const produkLain = purchase();
    const orderLain = tambahOrder(db, { vendorId: masukan.vendorId });
    tx.tulis(() => {
      assert.equal(repo.markPurchaseItemDeducted({ ...masukan, vendorId: lain }), 0);
      assert.equal(repo.markPurchaseItemDeducted({ ...masukan, productId: produkLain }), 0);
      assert.equal(repo.markPurchaseItemDeducted({ ...masukan, orderId: orderLain }), 0);
      assert.equal(repo.markPurchaseItemDeducted({ ...masukan, orderItemId: masukan.orderItemId + 999 }), 0);
    });
    assert.equal(keadaan(), "NOT_APPLIED");
  });

  test(`${label}: markPurchaseItemDeducted menolak item RENTAL`, async (t) => {
    const { db, repo, tx, vendorId, rental } = await siap(buat, t);
    const productId = rental();
    const { orderId, itemId } = tambahBooking(db, { vendorId, productId, mulai: D(10), akhir: D(12), status: "PENDING" });
    assert.equal(
      tx.tulis(() => repo.markPurchaseItemDeducted({ vendorId, productId, orderId, orderItemId: itemId, expectedQty: 1 })),
      0
    );
  });

  test(`${label}: markPurchaseItemDeducted menolak input yang salah bentuk dengan TypeError`, async (t) => {
    const { repo, tx, masukan } = await siapItem(t);
    for (const ubah of [{ orderId: 0 }, { orderItemId: 1.5 }, { expectedQty: -1 }, { expectedQty: "3" }, { vendorId: undefined }]) {
      assert.throws(
        () => tx.tulis(() => repo.markPurchaseItemDeducted({ ...masukan, ...ubah })),
        TypeError,
        teks(ubah)
      );
    }
  });

  // ---------- adjustPurchaseStock ----------

  test(`${label}: adjustPurchaseStock UPDATED jika stok sama dengan yang dilihat vendor`, async (t) => {
    const { db, repo, tx, vendorId, purchase } = await siap(buat, t);
    const id = purchase({ stok: 10 });
    const awal = baca(db, id);
    assert.deepEqual(
      tx.tulis(() => repo.adjustPurchaseStock({ vendorId, productId: id, expectedStock: 10, stock: 25 })),
      { outcome: "UPDATED", changes: 1 }
    );
    const akhir = baca(db, id);
    assert.equal(akhir.stok, 25);
    assert.notEqual(akhir.updated_at, awal.updated_at);
  });

  test(`${label}: adjustPurchaseStock UNCHANGED tidak menulis dan tidak mengubah updated_at`, async (t) => {
    const { db, repo, tx, vendorId, purchase } = await siap(buat, t);
    const id = purchase({ stok: 10 });
    const awal = baca(db, id);
    const sebelum = totalPerubahan(db);
    assert.deepEqual(
      tx.tulis(() => repo.adjustPurchaseStock({ vendorId, productId: id, expectedStock: 10, stock: 10 })),
      { outcome: "UNCHANGED", changes: 0 }
    );
    assert.equal(totalPerubahan(db), sebelum);
    assert.deepEqual(baca(db, id), awal);
  });

  test(`${label}: adjustPurchaseStock CONFLICT jika stok berubah setelah dilihat vendor (lost update)`, async (t) => {
    const { db, repo, tx, vendorId, purchase } = await siap(buat, t);
    const id = purchase({ stok: 10 });
    // Konfirmasi order mengurangi stok setelah vendor membuka form dengan stok 10.
    tx.tulis(() => repo.decrementPurchaseStock({ vendorId, productId: id, qty: 4 }));
    assert.deepEqual(
      tx.tulis(() => repo.adjustPurchaseStock({ vendorId, productId: id, expectedStock: 10, stock: 50 })),
      { outcome: "CONFLICT", changes: 0 }
    );
    assert.equal(baca(db, id).stok, 6);
  });

  test(`${label}: adjustPurchaseStock CONFLICT untuk RENTAL, SERVICE, vendor lain dan ID tidak ada`, async (t) => {
    const { db, repo, tx, vendorId, categoryId, purchase, rental } = await siap(buat, t);
    const p = purchase({ stok: 10 });
    const r = rental({ stok: 10 });
    const s = tambahProduk(db, { vendorId, categoryId, tipe: "SERVICE", mekanisme: "RFQ", hargaMulai: null });
    const lain = tambahVendor(db, {});
    const konflik = { outcome: "CONFLICT", changes: 0 };
    tx.tulis(() => {
      assert.deepEqual(repo.adjustPurchaseStock({ vendorId, productId: r, expectedStock: 10, stock: 11 }), konflik);
      assert.deepEqual(repo.adjustPurchaseStock({ vendorId, productId: s, expectedStock: 0, stock: 1 }), konflik);
      assert.deepEqual(repo.adjustPurchaseStock({ vendorId: lain, productId: p, expectedStock: 10, stock: 11 }), konflik);
      assert.deepEqual(repo.adjustPurchaseStock({ vendorId, productId: p + 999, expectedStock: 10, stock: 11 }), konflik);
    });
    assert.equal(baca(db, p).stok, 10);
    assert.equal(baca(db, r).stok, 10);
  });

  test(`${label}: adjustPurchaseStock boleh menurunkan ke nol dan menolak angka yang salah bentuk`, async (t) => {
    const { db, repo, tx, vendorId, purchase } = await siap(buat, t);
    const id = purchase({ stok: 10 });
    assert.deepEqual(
      tx.tulis(() => repo.adjustPurchaseStock({ vendorId, productId: id, expectedStock: 10, stock: 0 })),
      { outcome: "UPDATED", changes: 1 }
    );
    assert.equal(baca(db, id).stok, 0);
    for (const ubah of [{ stock: -1 }, { stock: 1.5 }, { stock: "5" }, { stock: MAKS_AMAN + 1 }, { expectedStock: -1 }, { expectedStock: undefined }]) {
      assert.throws(
        () => tx.tulis(() => repo.adjustPurchaseStock({ vendorId, productId: id, expectedStock: 0, stock: 1, ...ubah })),
        TypeError,
        teks(ubah)
      );
    }
  });

  // ---------- assessRental ----------

  const kandidat = (mulai, akhir, qty) => ({ startDate: D(mulai), endDate: D(akhir), qty });

  function nilai(ctx, productId, daftar) {
    const hasil = ctx.repo.assessRental({ vendorId: ctx.vendorId, productId, candidates: daftar });
    return hasil && { capacity: hasil.capacity, peak: hasil.peakQuantity, fits: hasil.fits };
  }

  test(`${label}: assessRental tanpa booking: kandidat muat dan peak sama dengan qty kandidat`, async (t) => {
    const ctx = await siap(buat, t);
    const id = ctx.rental();
    assert.deepEqual(await nilai(ctx, id, [kandidat(10, 12, 4)]), { capacity: 10, peak: 4n, fits: true });
    assert.equal(typeof ctx.repo.assessRental({ vendorId: ctx.vendorId, productId: id, candidates: [kandidat(10, 12, 4)] }).peakQuantity, "bigint");
  });

  test(`${label}: assessRental pas kapasitas muat, lebih satu tidak muat`, async (t) => {
    const ctx = await siap(buat, t);
    const id = ctx.rental();
    ctx.booking({ productId: id, mulai: D(10), akhir: D(12), qty: 6 });
    assert.deepEqual(await nilai(ctx, id, [kandidat(10, 12, 4)]), { capacity: 10, peak: 10n, fits: true });
    assert.deepEqual(await nilai(ctx, id, [kandidat(10, 12, 5)]), { capacity: 10, peak: 11n, fits: false });
  });

  test(`${label}: assessRental interval bersebelahan tidak menumpuk (akhir = awal)`, async (t) => {
    const ctx = await siap(buat, t);
    const id = ctx.rental();
    ctx.booking({ productId: id, mulai: D(10), akhir: D(12), qty: 10 });
    assert.deepEqual(await nilai(ctx, id, [kandidat(12, 14, 10)]), { capacity: 10, peak: 10n, fits: true });
    assert.deepEqual(await nilai(ctx, id, [kandidat(8, 10, 10)]), { capacity: 10, peak: 10n, fits: true });
    assert.equal((await nilai(ctx, id, [kandidat(11, 13, 1)])).fits, false);
  });

  test(`${label}: assessRental tumpang tindih sebagian, bersarang dan terpisah`, async (t) => {
    const ctx = await siap(buat, t);
    const parsial = ctx.rental();
    ctx.booking({ productId: parsial, mulai: D(10), akhir: D(13), qty: 6 });
    assert.deepEqual(await nilai(ctx, parsial, [kandidat(12, 15, 4)]), { capacity: 10, peak: 10n, fits: true });
    assert.deepEqual(await nilai(ctx, parsial, [kandidat(12, 15, 5)]), { capacity: 10, peak: 11n, fits: false });

    const bersarang = ctx.rental();
    ctx.booking({ productId: bersarang, mulai: D(10), akhir: D(20), qty: 3 });
    ctx.booking({ productId: bersarang, mulai: D(12), akhir: D(14), qty: 4 });
    assert.deepEqual(await nilai(ctx, bersarang, [kandidat(11, 18, 3)]), { capacity: 10, peak: 10n, fits: true });
    assert.deepEqual(await nilai(ctx, bersarang, [kandidat(11, 18, 4)]), { capacity: 10, peak: 11n, fits: false });

    const terpisah = ctx.rental();
    ctx.booking({ productId: terpisah, mulai: D(1), akhir: D(3), qty: 8 });
    ctx.booking({ productId: terpisah, mulai: D(5), akhir: D(7), qty: 8 });
    assert.deepEqual(await nilai(ctx, terpisah, [kandidat(3, 5, 2)]), { capacity: 10, peak: 2n, fits: true });
  });

  test(`${label}: assessRental mengevaluasi seluruh kandidat dengan interval masing-masing`, async (t) => {
    const ctx = await siap(buat, t);
    const id = ctx.rental();
    // Dua kandidat bersebelahan tidak ditumpuk menjadi satu puncak.
    assert.deepEqual(await nilai(ctx, id, [kandidat(10, 12, 6), kandidat(12, 14, 6)]), { capacity: 10, peak: 6n, fits: true });
    // Dua kandidat yang saling tumpang tindih ditumpuk.
    assert.deepEqual(await nilai(ctx, id, [kandidat(10, 13, 6), kandidat(12, 14, 5)]), { capacity: 10, peak: 11n, fits: false });
    // Satu kandidat bertabrakan dengan booking di tengah, yang lain tidak.
    ctx.booking({ productId: id, mulai: D(11), akhir: D(13), qty: 5 });
    assert.deepEqual(await nilai(ctx, id, [kandidat(10, 12, 6), kandidat(12, 14, 6)]), { capacity: 10, peak: 11n, fits: false });
    assert.deepEqual(await nilai(ctx, id, [kandidat(10, 11, 6), kandidat(13, 14, 6)]), { capacity: 10, peak: 6n, fits: true });
  });

  test(`${label}: assessRental mengabaikan overbooking lama di luar rentang kandidat`, async (t) => {
    const ctx = await siap(buat, t);
    const id = ctx.rental({ stok: 10 });
    ctx.booking({ productId: id, mulai: D(1), akhir: D(3), qty: 15 });
    assert.deepEqual(await nilai(ctx, id, [kandidat(10, 12, 2)]), { capacity: 10, peak: 2n, fits: true });
  });

  test(`${label}: assessRental hanya menghitung CONFIRMED, PROCESSING dan COMPLETED`, async (t) => {
    const ctx = await siap(buat, t);
    for (const [status, mengikat] of [
      ["CONFIRMED", true], ["PROCESSING", true], ["COMPLETED", true],
      ["PENDING", false], ["WAITING_QUOTE", false], ["REJECTED", false], ["CANCELLED", false],
    ]) {
      const id = ctx.rental();
      ctx.booking({ productId: id, mulai: D(10), akhir: D(12), qty: 10, status });
      assert.deepEqual(
        await nilai(ctx, id, [kandidat(10, 12, 1)]),
        { capacity: 10, peak: mengikat ? 11n : 1n, fits: !mengikat },
        status
      );
    }
  });

  test(`${label}: assessRental tetap menghitung booking order yang sudah soft-delete`, async (t) => {
    const ctx = await siap(buat, t);
    const id = ctx.rental();
    ctx.booking({ productId: id, mulai: D(10), akhir: D(12), qty: 10, dihapus: true });
    assert.deepEqual(await nilai(ctx, id, [kandidat(10, 12, 1)]), { capacity: 10, peak: 11n, fits: false });
  });

  test(`${label}: assessRental null untuk vendor lain, bukan RENTAL dan ID tidak ada`, async (t) => {
    const ctx = await siap(buat, t);
    const id = ctx.rental();
    const lain = tambahVendor(ctx.db, {});
    const p = ctx.purchase();
    const k = [kandidat(10, 12, 1)];
    assert.equal(ctx.repo.assessRental({ vendorId: lain, productId: id, candidates: k }), null);
    assert.equal(ctx.repo.assessRental({ vendorId: ctx.vendorId, productId: p, candidates: k }), null);
    assert.equal(ctx.repo.assessRental({ vendorId: ctx.vendorId, productId: id + 999, candidates: k }), null);
  });

  test(`${label}: assessRental berjalan tanpa transaksi tulis (hanya membaca)`, async (t) => {
    const ctx = await siap(buat, t);
    const id = ctx.rental();
    const sebelum = totalPerubahan(ctx.db);
    assert.equal(ctx.db.isTransaction, false);
    assert.equal((await nilai(ctx, id, [kandidat(10, 12, 1)])).fits, true);
    assert.equal(totalPerubahan(ctx.db), sebelum);
  });

  test(`${label}: assessRental menolak kandidat yang salah bentuk dengan TypeError`, async (t) => {
    const ctx = await siap(buat, t);
    const id = ctx.rental();
    const dasar = { startDate: D(10), endDate: D(12), qty: 1 };
    const salah = [
      undefined, null, [], {}, "x", [null], [{}],
      [{ ...dasar, startDate: "0000-12-10", endDate: "0000-12-12" }],
      [{ ...dasar, startDate: "2026-02-30" }], [{ ...dasar, startDate: "2026/12/10" }],
      [{ ...dasar, endDate: "2026-12-1" }], [{ ...dasar, startDate: 20261210 }],
      [{ ...dasar, endDate: D(10) }], [{ ...dasar, endDate: D(9) }],
      [{ ...dasar, qty: 0 }], [{ ...dasar, qty: -1 }], [{ ...dasar, qty: 1.5 }],
      [{ ...dasar, qty: "1" }], [{ ...dasar, qty: MAKS_AMAN + 1 }], [dasar, { ...dasar, qty: 0 }],
    ];
    for (const candidates of salah) {
      assert.throws(
        () => ctx.repo.assessRental({ vendorId: ctx.vendorId, productId: id, candidates }),
        TypeError,
        teks(candidates)
      );
    }
  });

  test(`${label}: assessRental gagal tertutup untuk data booking yang tidak dapat dipercaya`, async (t) => {
    // (a) vendor order berbeda dari vendor produk
    {
      const ctx = await siap(buat, t);
      const id = ctx.rental();
      const lain = tambahVendor(ctx.db, {});
      const orderId = tambahOrder(ctx.db, { vendorId: lain, status: "CONFIRMED" });
      tambahItem(ctx.db, { orderId, productId: id, qty: 1, tipe: "RENTAL", mulai: D(10), akhir: D(12) });
      assert.throws(() => nilai(ctx, id, [kandidat(20, 22, 1)]), DATA_INVALID);
    }
    // (b) snapshot NULL pada order yang berstatus reservasi (data lama)
    {
      const ctx = await siap(buat, t);
      const id = ctx.rental();
      ctx.db.exec("DROP TRIGGER trg_order_items_snapshot_wajib");
      const orderId = tambahOrder(ctx.db, { vendorId: ctx.vendorId, status: "COMPLETED" });
      ctx.db
        .prepare(
          `INSERT INTO order_items (order_id, product_id, qty, nama_produk_snapshot, satuan_snapshot, mekanisme_snapshot)
           VALUES (?, ?, 1, 'Lama', 'unit', 'TIERED')`
        )
        .run(orderId, id);
      assert.throws(() => nilai(ctx, id, [kandidat(20, 22, 1)]), DATA_INVALID);
    }
    // (c) qty di luar rentang aman
    {
      const ctx = await siap(buat, t);
      const id = ctx.rental();
      ctx.booking({ productId: id, mulai: D(10), akhir: D(12), qty: BIGINT_MAKS_SQLITE });
      assert.throws(() => nilai(ctx, id, [kandidat(20, 22, 1)]), DATA_INVALID);
    }
  });

  test(`${label}: assessRental tidak melampaui rentang aman saat booking sangat besar tapi valid`, async (t) => {
    const ctx = await siap(buat, t);
    const id = ctx.rental({ stok: 10 });
    ctx.booking({ productId: id, mulai: D(10), akhir: D(12), qty: BigInt(MAKS_AMAN) });
    ctx.booking({ productId: id, mulai: D(10), akhir: D(12), qty: BigInt(MAKS_AMAN) });
    const hasil = ctx.repo.assessRental({ vendorId: ctx.vendorId, productId: id, candidates: [kandidat(10, 12, 1)] });
    assert.equal(hasil.peakQuantity, BigInt(MAKS_AMAN) * 2n + 1n);
    assert.equal(hasil.fits, false);
  });

  // ---------- getRentalPeak ----------

  const jendela = (mulai, akhir) => ({ startDate: D(mulai), endDate: akhir === null ? null : D(akhir) });

  test(`${label}: getRentalPeak pada jendela tertutup memotong booking ke jendela`, async (t) => {
    const ctx = await siap(buat, t);
    const id = ctx.rental();
    ctx.booking({ productId: id, mulai: D(9), akhir: D(11), qty: 6 });
    ctx.booking({ productId: id, mulai: D(11), akhir: D(13), qty: 5 });
    assert.deepEqual(
      ctx.repo.getRentalPeak({ vendorId: ctx.vendorId, productId: id, window: jendela(10, 12) }),
      { capacity: 10, peakQuantity: 6n }
    );
  });

  test(`${label}: getRentalPeak mengabaikan booking yang berakhir tepat di awal atau mulai tepat di akhir jendela`, async (t) => {
    const ctx = await siap(buat, t);
    const id = ctx.rental();
    ctx.booking({ productId: id, mulai: D(8), akhir: D(10), qty: 4 });
    ctx.booking({ productId: id, mulai: D(12), akhir: D(14), qty: 3 });
    assert.deepEqual(
      ctx.repo.getRentalPeak({ vendorId: ctx.vendorId, productId: id, window: jendela(10, 12) }),
      { capacity: 10, peakQuantity: 0n }
    );
  });

  test(`${label}: getRentalPeak jendela terbuka menghitung sampai tak hingga dan melewatkan booking lampau`, async (t) => {
    const ctx = await siap(buat, t);
    const id = ctx.rental();
    ctx.booking({ productId: id, mulai: D(1), akhir: D(3), qty: 9 });
    ctx.booking({ productId: id, mulai: D(9), akhir: D(12), qty: 6 });
    ctx.booking({ productId: id, mulai: D(12), akhir: D(20), qty: 5 });
    ctx.booking({ productId: id, mulai: D(15), akhir: D(16), qty: 7 });
    assert.deepEqual(
      ctx.repo.getRentalPeak({ vendorId: ctx.vendorId, productId: id, window: jendela(11, null) }),
      { capacity: 10, peakQuantity: 12n }
    );
  });

  test(`${label}: getRentalPeak null untuk vendor lain dan bukan RENTAL`, async (t) => {
    const ctx = await siap(buat, t);
    const id = ctx.rental();
    const lain = tambahVendor(ctx.db, {});
    const p = ctx.purchase();
    assert.equal(ctx.repo.getRentalPeak({ vendorId: lain, productId: id, window: jendela(10, 12) }), null);
    assert.equal(ctx.repo.getRentalPeak({ vendorId: ctx.vendorId, productId: p, window: jendela(10, 12) }), null);
  });

  test(`${label}: getRentalPeak menolak jendela yang salah bentuk dengan TypeError`, async (t) => {
    const ctx = await siap(buat, t);
    const id = ctx.rental();
    const salah = [
      undefined, null, "x", [], {},
      { startDate: D(10) }, { startDate: D(10), endDate: undefined },
      { startDate: D(12), endDate: D(10) }, { startDate: D(10), endDate: D(10) },
      { startDate: "2026-13-01", endDate: null },
      { startDate: D(10), endDate: "2026-02-30" },
      { startDate: "0000-12-10", endDate: "0000-12-12" },
      { startDate: D(10), endDate: "0000-12-12" },
    ];

    for (const window of salah) {
      assert.throws(
        () => ctx.repo.getRentalPeak({ vendorId: ctx.vendorId, productId: id, window }),
        TypeError,
        teks(window)
      );
    }
  });

  // ---------- changeRentalCapacity ----------

  function ubah(ctx, productId, expectedCapacity, newCapacity, asOfDate = AS_OF) {
    return ctx.tx.tulis(() =>
      ctx.repo.changeRentalCapacity({ vendorId: ctx.vendorId, productId, expectedCapacity, newCapacity, asOfDate })
    );
  }

  test(`${label}: changeRentalCapacity menaikkan kapasitas tanpa memeriksa booking`, async (t) => {
    const ctx = await siap(buat, t);
    const id = ctx.rental({ stok: 10 });
    const awal = baca(ctx.db, id);
    assert.deepEqual(ubah(ctx, id, 10, 15), { outcome: "UPDATED", changes: 1 });
    const akhir = baca(ctx.db, id);
    assert.equal(akhir.stok, 15);
    assert.notEqual(akhir.updated_at, awal.updated_at);
  });

  test(`${label}: changeRentalCapacity menurunkan kapasitas jika tidak ada booking`, async (t) => {
    const ctx = await siap(buat, t);
    const id = ctx.rental({ stok: 10 });
    assert.deepEqual(ubah(ctx, id, 10, 0), { outcome: "UPDATED", changes: 1 });
    assert.equal(baca(ctx.db, id).stok, 0);
  });

  test(`${label}: changeRentalCapacity boleh turun tepat ke peak, tetapi BELOW_BOOKED_PEAK di bawahnya`, async (t) => {
    const ctx = await siap(buat, t);
    const id = ctx.rental({ stok: 10 });
    ctx.booking({ productId: id, mulai: D(10), akhir: D(12), qty: 6 });
    const awal = baca(ctx.db, id);
    assert.deepEqual(ubah(ctx, id, 10, 5), { outcome: "BELOW_BOOKED_PEAK", changes: 0, peakQuantity: 6n });
    assert.deepEqual(baca(ctx.db, id), awal);
    assert.deepEqual(ubah(ctx, id, 10, 6), { outcome: "UPDATED", changes: 1 });
    assert.equal(baca(ctx.db, id).stok, 6);
  });

  test(`${label}: changeRentalCapacity memakai puncak, bukan jumlah semua booking`, async (t) => {
    const ctx = await siap(buat, t);
    const id = ctx.rental({ stok: 10 });
    ctx.booking({ productId: id, mulai: D(10), akhir: D(12), qty: 6 });
    ctx.booking({ productId: id, mulai: D(12), akhir: D(14), qty: 6 });
    assert.deepEqual(ubah(ctx, id, 10, 6), { outcome: "UPDATED", changes: 1 });
  });

  test(`${label}: changeRentalCapacity STALE_OR_UNAVAILABLE jika expectedCapacity tidak cocok`, async (t) => {
    const ctx = await siap(buat, t);
    const id = ctx.rental({ stok: 10 });
    const awal = baca(ctx.db, id);
    assert.deepEqual(ubah(ctx, id, 9, 12), { outcome: "STALE_OR_UNAVAILABLE", changes: 0 });
    assert.deepEqual(baca(ctx.db, id), awal);
  });

  test(`${label}: changeRentalCapacity NO_OP untuk kapasitas sama tanpa write dan tanpa mengubah updated_at`, async (t) => {
    const ctx = await siap(buat, t);
    const id = ctx.rental({ stok: 10 });
    const awal = baca(ctx.db, id);
    const sebelum = totalPerubahan(ctx.db);
    assert.deepEqual(ubah(ctx, id, 10, 10), { outcome: "NO_OP", changes: 0 });
    assert.equal(totalPerubahan(ctx.db), sebelum);
    assert.deepEqual(baca(ctx.db, id), awal);
  });

  test(`${label}: changeRentalCapacity NO_OP tidak melewati pemeriksaan stale, scope dan tipe`, async (t) => {
    const ctx = await siap(buat, t);
    const id = ctx.rental({ stok: 10 });
    const p = ctx.purchase({ stok: 10 });
    const lain = tambahVendor(ctx.db, {});
    assert.deepEqual(ubah(ctx, id, 9, 9), { outcome: "STALE_OR_UNAVAILABLE", changes: 0 });
    assert.deepEqual(ubah(ctx, p, 10, 10), { outcome: "STALE_OR_UNAVAILABLE", changes: 0 });
    assert.deepEqual(
      ctx.tx.tulis(() =>
        ctx.repo.changeRentalCapacity({ vendorId: lain, productId: id, expectedCapacity: 10, newCapacity: 10, asOfDate: AS_OF })
      ),
      { outcome: "STALE_OR_UNAVAILABLE", changes: 0 }
    );
  });

  test(`${label}: changeRentalCapacity STALE_OR_UNAVAILABLE untuk bukan RENTAL, vendor lain dan ID tidak ada`, async (t) => {
    const ctx = await siap(buat, t);
    const id = ctx.rental({ stok: 10 });
    const p = ctx.purchase({ stok: 10 });
    const lain = tambahVendor(ctx.db, {});
    const tak = { outcome: "STALE_OR_UNAVAILABLE", changes: 0 };
    assert.deepEqual(ubah(ctx, p, 10, 20), tak);
    assert.deepEqual(ubah(ctx, id + 999, 10, 20), tak);
    assert.deepEqual(
      ctx.tx.tulis(() =>
        ctx.repo.changeRentalCapacity({ vendorId: lain, productId: id, expectedCapacity: 10, newCapacity: 20, asOfDate: AS_OF })
      ),
      tak
    );
    assert.equal(baca(ctx.db, p).stok, 10);
    assert.equal(baca(ctx.db, id).stok, 10);
  });

  test(`${label}: changeRentalCapacity mengabaikan booking yang sudah berakhir dan yang berakhir tepat di asOfDate`, async (t) => {
    const ctx = await siap(buat, t);
    const lampau = ctx.rental({ stok: 10 });
    ctx.booking({ productId: lampau, mulai: D(1), akhir: D(3), qty: 10 });
    assert.deepEqual(ubah(ctx, lampau, 10, 1), { outcome: "UPDATED", changes: 1 });

    const tepat = ctx.rental({ stok: 10 });
    ctx.booking({ productId: tepat, mulai: D(3), akhir: D(5), qty: 10 });
    assert.deepEqual(ubah(ctx, tepat, 10, 1), { outcome: "UPDATED", changes: 1 });
  });

  test(`${label}: changeRentalCapacity menghitung booking yang sedang berjalan pada asOfDate`, async (t) => {
    const ctx = await siap(buat, t);
    const id = ctx.rental({ stok: 10 });
    ctx.booking({ productId: id, mulai: D(3), akhir: D(8), qty: 10 });
    assert.deepEqual(ubah(ctx, id, 10, 4), { outcome: "BELOW_BOOKED_PEAK", changes: 0, peakQuantity: 10n });
  });

  test(`${label}: changeRentalCapacity menghitung order soft-delete dan mengabaikan status yang belum mengikat`, async (t) => {
    const ctx = await siap(buat, t);
    const terhapus = ctx.rental({ stok: 10 });
    ctx.booking({ productId: terhapus, mulai: D(10), akhir: D(12), qty: 8, dihapus: true });
    assert.deepEqual(ubah(ctx, terhapus, 10, 5), { outcome: "BELOW_BOOKED_PEAK", changes: 0, peakQuantity: 8n });

    const belum = ctx.rental({ stok: 10 });
    ctx.booking({ productId: belum, mulai: D(10), akhir: D(12), qty: 9, status: "PENDING" });
    assert.deepEqual(ubah(ctx, belum, 10, 1), { outcome: "UPDATED", changes: 1 });
  });

  test(`${label}: changeRentalCapacity memakai tanggal WIB dari pemanggil, bukan jam proses`, async (t) => {
    const ctx = await siap(buat, t);
    const id = ctx.rental({ stok: 10 });
    ctx.booking({ productId: id, mulai: D(10), akhir: D(12), qty: 10 });
    // Pada 2026-12-12 booking sudah berakhir (setengah terbuka), pada 2026-12-11 belum.
    assert.equal(ubah(ctx, id, 10, 3, D(11)).outcome, "BELOW_BOOKED_PEAK");
    assert.equal(ubah(ctx, id, 10, 3, D(12)).outcome, "UPDATED");
  });

  test(`${label}: changeRentalCapacity menolak input yang salah bentuk dengan TypeError`, async (t) => {
    const ctx = await siap(buat, t);
    const id = ctx.rental({ stok: 10 });
    const awal = baca(ctx.db, id);
    const dasar = { vendorId: ctx.vendorId, productId: id, expectedCapacity: 10, newCapacity: 12, asOfDate: AS_OF };
    const salah = [
      { expectedCapacity: -1 }, { expectedCapacity: 1.5 }, { expectedCapacity: undefined },
      { newCapacity: "5" }, { newCapacity: -1 }, { newCapacity: MAKS_AMAN + 1 },
      { asOfDate: undefined },
      { asOfDate: "2026-13-01" },
      { asOfDate: "2026-12-5" },
      { asOfDate: new Date() },
    ];

    for (const ubahan of salah) {
      assert.throws(
        () => ctx.tx.tulis(() => ctx.repo.changeRentalCapacity({ ...dasar, ...ubahan })),
        TypeError,
        teks(ubahan)
      );
    }
    assert.deepEqual(baca(ctx.db, id), awal);
  });

  test(`${label}: changeRentalCapacity menolak asOfDate tahun 0000 tanpa mengubah stok atau updated_at`, async (t) => {
    const ctx = await siap(buat, t);
    const id = ctx.rental({ stok: 10 });
    const awal = baca(ctx.db, id);

    assert.throws(() => ubah(ctx, id, 10, 9, "0000-12-10"), TypeError);
    assert.deepEqual(baca(ctx.db, id), awal);
  });

  test(`${label}: changeRentalCapacity penurunan gagal tertutup untuk data booking rusak, kenaikan tidak membacanya`, async (t) => {
    const ctx = await siap(buat, t);
    const id = ctx.rental({ stok: 10 });
    ctx.booking({ productId: id, mulai: D(10), akhir: D(12), qty: BIGINT_MAKS_SQLITE });
    assert.throws(() => ubah(ctx, id, 10, 5), DATA_INVALID);
    assert.equal(baca(ctx.db, id).stok, 10);
    assert.deepEqual(ubah(ctx, id, 10, 20), { outcome: "UPDATED", changes: 1 });
  });

  test(`${label}: changeRentalCapacity menolak booking historis bertahun 0000 tanpa mengubah stok atau updated_at`, async (t) => {
    const ctx = await siap(buat, t);
    const id = ctx.rental({ stok: 10 });
    const { itemId } = ctx.booking({ productId: id, mulai: "2026-12-10", akhir: "2026-12-12" });

    const hasilUpdate = ctx.db
      .prepare(
        `UPDATE order_items
         SET rental_start_date = '0000-12-10', rental_end_date = '0000-12-12', rental_days = 2
         WHERE order_item_id = ?`
      )
      .run(itemId);
    assert.equal(hasilUpdate.changes, 1);
    const bookingRusak = ctx.db
      .prepare("SELECT rental_start_date, rental_end_date FROM order_items WHERE order_item_id = ?")
      .get(itemId);
    assert.equal(bookingRusak.rental_start_date, "0000-12-10");
    assert.equal(bookingRusak.rental_end_date, "0000-12-12");

    const awal = baca(ctx.db, id);
    assert.throws(() => ubah(ctx, id, 10, 9), DATA_INVALID);
    assert.deepEqual(baca(ctx.db, id), awal);
  });

  test(`${label}: error di tengah transaksi membatalkan perubahan kapasitas dan stok`, async (t) => {
    const ctx = await siap(buat, t);
    const id = ctx.rental({ stok: 10 });
    const p = ctx.purchase({ stok: 10 });
    assert.throws(() =>
      ctx.tx.tulis(() => {
        ctx.repo.changeRentalCapacity({ vendorId: ctx.vendorId, productId: id, expectedCapacity: 10, newCapacity: 20, asOfDate: AS_OF });
        ctx.repo.decrementPurchaseStock({ vendorId: ctx.vendorId, productId: p, qty: 5 });
        throw new Error("gagal setelah dua write");
      })
    );
    assert.equal(baca(ctx.db, id).stok, 10);
    assert.equal(baca(ctx.db, p).stok, 10);
  });
}

// ---------- WAL nyata: dua koneksi ----------

function bukaDuaKoneksi(t) {
  const folder = mkdtempSync(join(tmpdir(), "es-inventori-wal-"));
  const lokasi = join(folder, "inventori.db");
  const a = new DatabaseSync(lokasi);
  assert.equal(a.prepare("PRAGMA journal_mode = WAL").get().journal_mode, "wal");
  a.exec("PRAGMA foreign_keys = ON");
  const b = new DatabaseSync(lokasi);
  b.exec("PRAGMA foreign_keys = ON");
  b.exec("PRAGMA busy_timeout = 0");
  t.after(() => {
    b.close();
    a.close();
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  return { a, b };
}

async function siapWal(t) {
  const { a, b } = bukaDuaKoneksi(t);
  await migrateDatabase(a);
  const { vendorId, categoryId } = siapkanDasar(a);
  const productId = tambahProduk(a, { vendorId, categoryId, tipe: "RENTAL", stok: 10 });
  tambahBooking(a, { vendorId, productId, mulai: D(10), akhir: D(12), qty: 3 });
  const guardLonggar = { assertWriteTransaction() {} };
  return {
    a,
    b,
    vendorId,
    productId,
    repoA: createInventoryRepository(a, guardLonggar),
    repoB: createInventoryRepository(b, guardLonggar),
    cek: (repo, qty) =>
      repo.assessRental({ vendorId, productId, candidates: [{ startDate: D(10), endDate: D(12), qty }] }),
  };
}

test("WAL: writer kedua sibuk, lalu hitung ulang peak setelah commit dan tolak konfirmasi yang melampaui kapasitas", async (t) => {
  const { a, b, vendorId, productId, repoA, repoB, cek } = await siapWal(t);

  a.exec("BEGIN IMMEDIATE");
  let aSelesai = false;
  try {
    assert.equal(cek(repoA, 5).fits, true); // 3 + 5 = 8
    tambahBooking(a, { vendorId, productId, mulai: D(10), akhir: D(12), qty: 5 });
    assert.throws(() => b.exec("BEGIN IMMEDIATE"), /locked|busy/i);
    a.exec("COMMIT");
    aSelesai = true;
  } finally {
    if (!aSelesai) a.exec("ROLLBACK");
  }

  b.exec("BEGIN IMMEDIATE");
  try {
    const hasil = cek(repoB, 5); // 3 + 5 + 5 = 13
    assert.equal(hasil.peakQuantity, 13n);
    assert.equal(hasil.fits, false);
  } finally {
    b.exec("ROLLBACK");
  }
});

test("WAL: rollback writer pertama memungkinkan konfirmasi kedua jika kapasitas cukup", async (t) => {
  const { a, b, vendorId, productId, repoA, repoB, cek } = await siapWal(t);

  a.exec("BEGIN IMMEDIATE");
  assert.equal(cek(repoA, 5).fits, true);
  tambahBooking(a, { vendorId, productId, mulai: D(10), akhir: D(12), qty: 5 });
  assert.throws(() => b.exec("BEGIN IMMEDIATE"), /locked|busy/i);
  a.exec("ROLLBACK");

  b.exec("BEGIN IMMEDIATE");
  try {
    const hasil = cek(repoB, 5);
    assert.equal(hasil.peakQuantity, 8n);
    assert.equal(hasil.fits, true);
  } finally {
    b.exec("ROLLBACK");
  }
});

test("WAL: pembaca dalam snapshot tidak melihat booking yang di-commit penulis lain sampai snapshot selesai", async (t) => {
  const { a, b, vendorId, productId, repoA, repoB, cek } = await siapWal(t);

  a.exec("BEGIN DEFERRED");
  try {
    assert.equal(cek(repoA, 1).peakQuantity, 4n);
    b.exec("BEGIN IMMEDIATE");
    tambahBooking(b, { vendorId, productId, mulai: D(10), akhir: D(12), qty: 5 });
    b.exec("COMMIT");
    assert.equal(cek(repoA, 1).peakQuantity, 4n);
    assert.equal(
      repoA.getRentalPeak({ vendorId, productId, window: { startDate: D(10), endDate: D(12) } }).peakQuantity,
      3n
    );
  } finally {
    a.exec("ROLLBACK");
  }
  assert.equal(cek(repoA, 1).peakQuantity, 9n);
  assert.equal(cek(repoB, 1).peakQuantity, 9n);
});

test("WAL: compare-and-set kapasitas dan stok tidak menimpa perubahan koneksi lain", async (t) => {
  const { a, b, vendorId, productId } = await siapWal(t);
  const guard = { assertWriteTransaction() {} };
  const repoA = createInventoryRepository(a, guard);
  const repoB = createInventoryRepository(b, guard);
  const asOfDate = D(5);

  b.exec("BEGIN IMMEDIATE");
  assert.deepEqual(
    repoB.changeRentalCapacity({ vendorId, productId, expectedCapacity: 10, newCapacity: 20, asOfDate }),
    { outcome: "UPDATED", changes: 1 }
  );
  b.exec("COMMIT");

  a.exec("BEGIN IMMEDIATE");
  try {
    // Koneksi A masih menganggap kapasitas 10, tetapi nilai tersimpan sudah 20.
    assert.deepEqual(
      repoA.changeRentalCapacity({ vendorId, productId, expectedCapacity: 10, newCapacity: 4, asOfDate }),
      { outcome: "STALE_OR_UNAVAILABLE", changes: 0 }
    );
  } finally {
    a.exec("ROLLBACK");
  }
  assert.equal(a.prepare("SELECT stok FROM products WHERE product_id = ?").get(productId).stok, 20);
});
