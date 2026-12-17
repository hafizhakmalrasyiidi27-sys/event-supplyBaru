import { types } from "node:util";

const activeImmediateTransactions = new WeakSet();

export function isImmediateTransactionActive(db) {
  return activeImmediateTransactions.has(db) && db.isTransaction !== false;
}

/**
 * Membuat pembungkus transaksi untuk satu koneksi `db` (DatabaseSync).
 *
 * Aturan pemakaian:
 * - Callback harus SINKRON. `async function` ditolak sebelum callback dijalankan,
 *   dan callback biasa yang mengembalikan Promise/thenable ditolak lalu di-rollback.
 * - Dilarang ada efek samping asinkron di dalam callback (await, setTimeout,
 *   callback I/O, dan sejenisnya). Setelah transaksi selesai, pekerjaan yang
 *   tertunda akan berjalan di luar transaksi. Pemeriksaan di bawah hanya
 *   menangkap kasus yang terlihat dari bentuk fungsi dan nilai kembaliannya;
 *   ia tidak menjamin semua efek samping asinkron dapat dicegah.
 * - Hashing password dan pekerjaan lambat lain dilakukan di luar transaksi.
 * - Transaksi bersarang tidak didukung.
 */
export function createTransactionRunner(db) {
  let aktif = false;

  return function runInTransaction(callback) {
    if (typeof callback !== "function") {
      throw new TypeError("Callback transaksi harus berupa fungsi");
    }
    if (types.isAsyncFunction(callback)) {
      throw new TypeError(
        "Callback transaksi harus synchronous, async function tidak diizinkan"
      );
    }
    if (aktif) {
      throw new Error("Transaksi bersarang tidak didukung");
    }

    db.exec("BEGIN IMMEDIATE");
    aktif = true;
    activeImmediateTransactions.add(db);

    let hasil;
    try {
      hasil = callback();

      const seperti_promise =
        hasil !== null &&
        (typeof hasil === "object" || typeof hasil === "function") &&
        typeof hasil.then === "function";
      if (seperti_promise) {
        // Cegah unhandled rejection dari promise yang kita tolak.
        hasil.then(undefined, () => {});
        throw new TypeError("Callback transaksi harus synchronous, tanpa await");
      }

      db.exec("COMMIT");
    } catch (error) {
      try {
        db.exec("ROLLBACK");
      } catch {
        // Tidak ada transaksi yang bisa di-rollback; error asli tetap dilempar.
      }
      throw error;
    } finally {
      activeImmediateTransactions.delete(db);
      aktif = false;
    }

    return hasil;
  };
}
