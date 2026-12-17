// Repository inventori: stok PURCHASE dan kapasitas RENTAL (DB-02).
//
// Aturan pemakaian (disetujui Arqam):
// - Semua method TULIS dipanggil di dalam transaksi tulis milik service
//   (BEGIN IMMEDIATE, koneksi yang sama). Repository TIDAK membuka transaksi,
//   TIDAK membuat transaksi bersarang, dan TIDAK mengulang (retry) apa pun.
// - Method tulis memanggil `assertWriteTransaction()` lebih dulu. Callback itu
//   milik service (CP04) dan harus melempar error jika koneksi ini belum berada
//   di transaksi tulis. Repository tidak menangkap error tersebut.
// - Method baca (findByVendorAndProduct, assessRental, getRentalPeak) dipanggil
//   di dalam snapshot baca atau tulis milik pemanggil supaya beberapa statement
//   membaca keadaan yang sama.
// - Otorisasi, status order, harga, dan keputusan bisnis ada di service.
//   Repository hanya memeriksa scope vendor, tipe produk, dan rentang angka.
//
// Input yang salah bentuk menghasilkan TypeError. Data di database yang tidak
// dapat dipercaya menghasilkan InventoryDataError (code INVENTORY_DATA_INVALID);
// service membungkusnya sebelum respons HTTP.

const MAKS_AMAN = Number.MAX_SAFE_INTEGER;
const MAKS_AMAN_BIG = BigInt(MAKS_AMAN);
const POLA_TANGGAL = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_HARI = 86_400_000;
const STATUS_MENGIKAT = "('CONFIRMED', 'PROCESSING', 'COMPLETED')";
const WAKTU_SEKARANG = "strftime('%Y-%m-%dT%H:%M:%SZ', 'now')";

export class InventoryDataError extends Error {
  constructor(detail) {
    super("Data inventori tidak dapat dipercaya");
    this.name = "InventoryDataError";
    this.code = "INVENTORY_DATA_INVALID";
    // Detail hanya untuk log internal. Jangan diteruskan ke respons HTTP.
    this.detail = detail;
  }
}

// ---------- validasi input (TypeError) ----------

function bulatPositif(nilai, nama) {
  if (!Number.isSafeInteger(nilai) || nilai <= 0) {
    throw new TypeError(`${nama} harus bilangan bulat positif yang aman`);
  }
  return nilai;
}

function bulatNonNegatif(nilai, nama) {
  if (!Number.isSafeInteger(nilai) || nilai < 0) {
    throw new TypeError(`${nama} harus bilangan bulat nol atau positif yang aman`);
  }
  return nilai;
}

function tanggalValid(nilai) {
  if (typeof nilai !== "string" || !POLA_TANGGAL.test(nilai)) return false;
  if (nilai.slice(0, 4) === "0000") return false;

  const waktu = Date.parse(`${nilai}T00:00:00Z`);

  return (
    !Number.isNaN(waktu) &&
    new Date(waktu).toISOString().slice(0, 10) === nilai
  );
}

function tanggalKalender(nilai, nama) {
  if (!tanggalValid(nilai)) {
    throw new TypeError(`${nama} harus tanggal kalender YYYY-MM-DD yang valid`);
  }
  return nilai;
}

function objek(nilai, nama) {
  if (nilai === null || typeof nilai !== "object" || Array.isArray(nilai)) {
    throw new TypeError(`${nama} harus berupa objek`);
  }
  return nilai;
}

function cakupan(input) {
  const o = objek(input, "Input");
  return {
    vendorId: bulatPositif(o.vendorId, "vendorId"),
    productId: bulatPositif(o.productId, "productId"),
  };
}

function periksaKandidat(daftar) {
  if (!Array.isArray(daftar) || daftar.length === 0) {
    throw new TypeError("candidates harus array dengan minimal satu kandidat");
  }
  return daftar.map((k, i) => {
    const o = objek(k, `candidates[${i}]`);
    const mulai = tanggalKalender(o.startDate, `candidates[${i}].startDate`);
    const akhir = tanggalKalender(o.endDate, `candidates[${i}].endDate`);
    if (!(mulai < akhir)) {
      throw new TypeError(`candidates[${i}] harus punya endDate setelah startDate`);
    }
    return { start: mulai, end: akhir, qty: BigInt(bulatPositif(o.qty, `candidates[${i}].qty`)) };
  });
}

function periksaJendela(jendela) {
  const o = objek(jendela, "window");
  const mulai = tanggalKalender(o.startDate, "window.startDate");
  if (o.endDate === null) return { mulai, akhir: null };
  const akhir = tanggalKalender(o.endDate, "window.endDate");
  if (!(mulai < akhir)) {
    throw new TypeError("window.endDate harus setelah window.startDate");
  }
  return { mulai, akhir };
}

// ---------- pembacaan data database (InventoryDataError) ----------

// Statement baca memakai setReadBigInts, jadi semua INTEGER datang sebagai BigInt
// dan nilai di luar rentang aman terdeteksi, bukan dibulatkan diam-diam.
function angkaDb(nilai, nama, { min }) {
  if (typeof nilai !== "bigint" || nilai < BigInt(min) || nilai > MAKS_AMAN_BIG) {
    throw new InventoryDataError(`${nama} di luar rentang aman`);
  }
  return Number(nilai);
}

function nomorHari(tanggal) {
  return Date.parse(`${tanggal}T00:00:00Z`) / MS_PER_HARI;
}

function petakanProduk(baris) {
  const tipe = baris.transactionType ?? null;
  let stock = baris.stock ?? null;
  if (stock !== null) stock = angkaDb(stock, "products.stok", { min: 0 });
  if ((tipe === "PURCHASE" || tipe === "RENTAL") && stock === null) {
    throw new InventoryDataError("stok produk GOODS tidak boleh NULL");
  }
  return {
    productId: angkaDb(baris.productId, "products.product_id", { min: 1 }),
    vendorId: angkaDb(baris.vendorId, "products.vendor_id", { min: 1 }),
    transactionType: tipe,
    stock,
    isActive: baris.isActive === 1n,
  };
}

function petakanReservasi(baris, vendorId) {
  const rujukan = `order_item ${String(baris.itemId)}`;
  if (baris.orderVendorId !== BigInt(vendorId)) {
    throw new InventoryDataError(`${rujukan}: vendor order berbeda dengan vendor produk`);
  }
  if (baris.transactionType !== "RENTAL" || baris.rentalPriceUnit !== "DAY") {
    throw new InventoryDataError(`${rujukan}: snapshot bukan RENTAL/DAY`);
  }
  if (!tanggalValid(baris.startDate) || !tanggalValid(baris.endDate) || !(baris.startDate < baris.endDate)) {
    throw new InventoryDataError(`${rujukan}: interval tanggal tidak valid`);
  }
  const hariDihitung = nomorHari(baris.endDate) - nomorHari(baris.startDate);
  if (baris.rentalDays !== BigInt(hariDihitung)) {
    throw new InventoryDataError(`${rujukan}: rental_days tidak cocok dengan interval`);
  }
  const qty = angkaDb(baris.qty, "order_items.qty", { min: 1 });
  return { start: baris.startDate, end: baris.endDate, qty: BigInt(qty) };
}

// ---------- sapuan garis (sweep-line) pada interval setengah terbuka [mulai, akhir) ----------

// Tanpa kandidat: puncak booking di dalam `jendela` (akhir null = tak berbatas).
// Dengan kandidat: puncak total (booking + kandidat) hanya pada saat ada kandidat
// aktif, sehingga overbooking lama di luar rentang kandidat tidak ikut diperhitungkan.
function hitungPuncak({ booking, kandidat = [], jendela = null }) {
  const peristiwa = new Map();
  const catat = (tanggal, kunci, delta) => {
    const entri = peristiwa.get(tanggal) ?? { b: 0n, k: 0n };
    entri[kunci] += delta;
    peristiwa.set(tanggal, entri);
  };

  for (const b of booking) {
    const mulai = jendela && b.start < jendela.mulai ? jendela.mulai : b.start;
    const akhir = jendela && jendela.akhir !== null && b.end > jendela.akhir ? jendela.akhir : b.end;
    if (mulai < akhir) {
      catat(mulai, "b", b.qty);
      catat(akhir, "b", -b.qty);
    }
  }
  for (const k of kandidat) {
    catat(k.start, "k", k.qty);
    catat(k.end, "k", -k.qty);
  }

  // Semua perubahan beban terjadi pada tanggal peristiwa, jadi beban sesudah
  // menerapkan seluruh peristiwa di satu tanggal berlaku sampai tanggal berikutnya.
  let b = 0n;
  let k = 0n;
  let puncak = 0n;
  for (const tanggal of [...peristiwa.keys()].sort()) {
    const entri = peristiwa.get(tanggal);
    b += entri.b;
    k += entri.k;
    const dihitung = kandidat.length > 0 ? k > 0n : b > 0n;
    if (dihitung && b + k > puncak) puncak = b + k;
  }
  return puncak;
}

// ---------- factory ----------

export function createInventoryRepository(db, opsi = {}) {
  if (db === null || typeof db !== "object" || typeof db.prepare !== "function") {
    throw new TypeError("createInventoryRepository membutuhkan koneksi database");
  }
  const { assertWriteTransaction } = objek(opsi, "Opsi");
  if (typeof assertWriteTransaction !== "function") {
    throw new TypeError("assertWriteTransaction harus berupa fungsi");
  }

  const cache = new Map();
  const siap = (kunci, sql, { bigInt = false } = {}) => {
    let stmt = cache.get(kunci);
    if (!stmt) {
      stmt = db.prepare(sql);
      if (bigInt) stmt.setReadBigInts(true);
      cache.set(kunci, stmt);
    }
    return stmt;
  };

  const perubahan = (hasil) => {
    const n = Number(hasil.changes);
    if (n !== 0 && n !== 1) {
      throw new InventoryDataError(`jumlah baris berubah tidak wajar: ${n}`);
    }
    return n;
  };

  function ambilProduk(vendorId, productId) {
    const baris = siap(
      "produk",
      `SELECT product_id AS productId, vendor_id AS vendorId, transaction_type AS transactionType,
              stok AS stock, is_active AS isActive
       FROM products WHERE vendor_id = ? AND product_id = ?`,
      { bigInt: true }
    ).get(vendorId, productId);
    return baris ? petakanProduk(baris) : null;
  }

  function ambilBooking(vendorId, productId) {
    return siap(
      "reservasi",
      `SELECT i.order_item_id AS itemId, o.vendor_id AS orderVendorId, i.qty AS qty,
              i.transaction_type_snapshot AS transactionType,
              i.rental_price_unit_snapshot AS rentalPriceUnit,
              i.rental_start_date AS startDate, i.rental_end_date AS endDate,
              i.rental_days AS rentalDays
       FROM products p
       JOIN order_items i ON i.product_id = p.product_id
       JOIN orders o ON o.order_id = i.order_id
       WHERE p.product_id = ? AND p.vendor_id = ? AND p.transaction_type = 'RENTAL'
         AND o.status IN ${STATUS_MENGIKAT}
       ORDER BY i.order_item_id`,
      { bigInt: true }
    )
      .all(productId, vendorId)
      .map((baris) => petakanReservasi(baris, vendorId));
  }

  // Produk RENTAL dalam scope vendor beserta booking yang masih mengikat.
  function ambilRental(vendorId, productId) {
    const produk = ambilProduk(vendorId, productId);
    if (!produk || produk.transactionType !== "RENTAL") return null;
    return { capacity: produk.stock, booking: ambilBooking(vendorId, productId) };
  }

  const repo = {
    findByVendorAndProduct(input) {
      const { vendorId, productId } = cakupan(input);
      return ambilProduk(vendorId, productId);
    },

    // Mengurangi stok PURCHASE tepat `qty`. 1 = berhasil, 0 = tidak ada yang berubah
    // (produk bukan milik vendor, bukan PURCHASE, atau stok kurang).
    decrementPurchaseStock(input) {
      assertWriteTransaction();
      const { vendorId, productId } = cakupan(input);
      const qty = bulatPositif(input.qty, "qty");
      return perubahan(
        siap(
          "kurangiStok",
          `UPDATE products
           SET stok = stok - ?, updated_at = ${WAKTU_SEKARANG}
           WHERE vendor_id = ? AND product_id = ? AND transaction_type = 'PURCHASE'
             AND typeof(stok) = 'integer' AND stok BETWEEN 0 AND ${MAKS_AMAN} AND stok >= ?`
        ).run(qty, vendorId, productId, qty)
      );
    },

    // Menandai satu item PURCHASE sebagai sudah dikurangi. Hanya dari NOT_APPLIED,
    // untuk order PENDING milik vendor yang sama dan belum soft-delete.
    markPurchaseItemDeducted(input) {
      assertWriteTransaction();
      const { vendorId, productId } = cakupan(input);
      const orderId = bulatPositif(input.orderId, "orderId");
      const orderItemId = bulatPositif(input.orderItemId, "orderItemId");
      const expectedQty = bulatPositif(input.expectedQty, "expectedQty");
      return perubahan(
        siap(
          "tandaiItem",
          `UPDATE order_items
           SET stock_state = 'DEDUCTED'
           WHERE order_item_id = ? AND order_id = ? AND product_id = ? AND qty = ?
             AND transaction_type_snapshot = 'PURCHASE' AND stock_state = 'NOT_APPLIED'
             AND EXISTS (
               SELECT 1 FROM orders o JOIN products p ON p.product_id = order_items.product_id
               WHERE o.order_id = order_items.order_id AND o.vendor_id = ? AND o.status = 'PENDING'
                 AND o.deleted_at IS NULL AND p.vendor_id = o.vendor_id
                 AND p.transaction_type = 'PURCHASE'
             )`
        ).run(orderItemId, orderId, productId, expectedQty, vendorId)
      );
    },

    // Koreksi stok oleh vendor dengan compare-and-set terhadap stok yang dilihat vendor.
    adjustPurchaseStock(input) {
      assertWriteTransaction();
      const { vendorId, productId } = cakupan(input);
      const expectedStock = bulatNonNegatif(input.expectedStock, "expectedStock");
      const stock = bulatNonNegatif(input.stock, "stock");

      const produk = ambilProduk(vendorId, productId);
      if (!produk || produk.transactionType !== "PURCHASE" || produk.stock !== expectedStock) {
        return { outcome: "CONFLICT", changes: 0 };
      }
      if (stock === expectedStock) return { outcome: "UNCHANGED", changes: 0 };

      const n = perubahan(
        siap(
          "setelStok",
          `UPDATE products
           SET stok = ?, updated_at = ${WAKTU_SEKARANG}
           WHERE product_id = ? AND vendor_id = ? AND transaction_type = 'PURCHASE' AND stok = ?`
        ).run(stock, productId, vendorId, expectedStock)
      );
      return n === 1 ? { outcome: "UPDATED", changes: 1 } : { outcome: "CONFLICT", changes: 0 };
    },

    // Memeriksa apakah SEMUA kandidat muat. Puncak dihitung hanya saat ada kandidat aktif.
    assessRental(input) {
      const { vendorId, productId } = cakupan(input);
      const kandidat = periksaKandidat(input.candidates);
      const rental = ambilRental(vendorId, productId);
      if (!rental) return null;
      const peakQuantity = hitungPuncak({ booking: rental.booking, kandidat });
      return {
        capacity: rental.capacity,
        peakQuantity,
        fits: peakQuantity <= BigInt(rental.capacity),
      };
    },

    // Puncak booking yang mengikat dalam satu jendela [startDate, endDate) atau [startDate, tak hingga).
    getRentalPeak(input) {
      const { vendorId, productId } = cakupan(input);
      const jendela = periksaJendela(input.window);
      const rental = ambilRental(vendorId, productId);
      if (!rental) return null;
      return {
        capacity: rental.capacity,
        peakQuantity: hitungPuncak({ booking: rental.booking, jendela }),
      };
    },

    // Mengubah kapasitas RENTAL. Penurunan diperiksa terhadap puncak booking pada
    // [asOfDate, tak hingga). Nilai yang sama = NO_OP tanpa menulis apa pun.
    changeRentalCapacity(input) {
      assertWriteTransaction();
      const { vendorId, productId } = cakupan(input);
      const expectedCapacity = bulatNonNegatif(input.expectedCapacity, "expectedCapacity");
      const newCapacity = bulatNonNegatif(input.newCapacity, "newCapacity");
      const asOfDate = tanggalKalender(input.asOfDate, "asOfDate");

      const produk = ambilProduk(vendorId, productId);
      if (!produk || produk.transactionType !== "RENTAL" || produk.stock !== expectedCapacity) {
        return { outcome: "STALE_OR_UNAVAILABLE", changes: 0 };
      }
      if (newCapacity === expectedCapacity) return { outcome: "NO_OP", changes: 0 };

      if (newCapacity < expectedCapacity) {
        const peakQuantity = hitungPuncak({
          booking: ambilBooking(vendorId, productId),
          jendela: { mulai: asOfDate, akhir: null },
        });
        if (peakQuantity > BigInt(newCapacity)) {
          return { outcome: "BELOW_BOOKED_PEAK", changes: 0, peakQuantity };
        }
      }

      const n = perubahan(
        siap(
          "ubahKapasitas",
          `UPDATE products
           SET stok = ?, updated_at = ${WAKTU_SEKARANG}
           WHERE product_id = ? AND vendor_id = ? AND transaction_type = 'RENTAL' AND stok = ?`
        ).run(newCapacity, productId, vendorId, expectedCapacity)
      );
      return n === 1
        ? { outcome: "UPDATED", changes: 1 }
        : { outcome: "STALE_OR_UNAVAILABLE", changes: 0 };
    },
  };

  return Object.freeze(repo);
}
