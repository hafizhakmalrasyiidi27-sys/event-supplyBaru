import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { migrateDatabase } from "../database/migrate.mjs";
import { createProductsRepository } from "./products.mjs";
import {
  JENIS_DB, siapkanDasar, tambahKategori, tambahProduk, tambahProdukLama,
  tambahTier, tambahUser, tambahVendor,
} from "./katalog-fixture.mjs";

const KUNCI_PRODUK = [
  "id", "name", "description", "categoryId", "categoryName", "vendorId", "vendorName",
  "verificationStatus", "transactionType", "mechanism", "unit", "minOrder",
  "startingPrice", "stock", "rentalPriceUnit",
];

const ids = (hasil) => hasil.rows.map((r) => r.id);

test("factory menolak argumen yang bukan database", () => {
  assert.throws(() => createProductsRepository(null), TypeError);
  assert.throws(() => createProductsRepository({}), TypeError);
});

for (const [label, buat] of JENIS_DB) {
  const mulai = async (t) => {
    const db = await buat(t);
    return { db, repo: createProductsRepository(db), ...siapkanDasar(db) };
  };

  async function mulaiDenganProdukLama(t) {
    let produkLama;
    let categoryId;
    const db = await buat(t, (connection) => {
      const dasar = siapkanDasar(connection);
      categoryId = dasar.categoryId;
      produkLama = tambahProdukLama(connection, dasar);
    });
    return { db, repo: createProductsRepository(db), categoryId, produkLama };
  }

  // ---------- bentuk data ----------

  test(`${label}: bentuk ProductRow sesuai kontrak, objek biasa, tanpa kolom internal`, async (t) => {
    const { db, repo, vendorId, categoryId } = await mulai(t);
    const id = tambahProduk(db, {
      vendorId, categoryId, nama: "Seminar Kit Basic", spesifikasi: "Tas", satuan: "paket",
      minOrder: 10, hargaMulai: 25000, stok: 500,
    });

    const daftar = repo.listPublic({});
    const detail = repo.findPublicById(id);
    assert.deepEqual(detail, {
      id, name: "Seminar Kit Basic", description: "Tas",
      categoryId, categoryName: "Kategori Dasar",
      vendorId, vendorName: "Vendor Dasar", verificationStatus: "VERIFIED",
      transactionType: "PURCHASE", mechanism: "TIERED", unit: "paket", minOrder: 10,
      startingPrice: 25000, stock: 500, rentalPriceUnit: null,
    });
    assert.deepEqual(daftar.rows[0], detail);
    assert.deepEqual(Object.keys(daftar.rows[0]), KUNCI_PRODUK);
    assert.equal(Object.getPrototypeOf(daftar.rows[0]), Object.prototype);
    assert.equal(daftar.totalItems, 1);
  });

  test(`${label}: tiga tipe transaksi dipetakan benar (stok SERVICE null, RENTAL punya satuan DAY)`, async (t) => {
    const { db, repo, vendorId, categoryId } = await mulai(t);
    const beli = tambahProduk(db, { vendorId, categoryId, tipe: "PURCHASE" });
    const sewa = tambahProduk(db, { vendorId, categoryId, tipe: "RENTAL", stok: 4 });
    const jasa = tambahProduk(db, { vendorId, categoryId, tipe: "SERVICE", mekanisme: "RFQ", hargaMulai: null });

    const b = repo.findPublicById(beli);
    const s = repo.findPublicById(sewa);
    const j = repo.findPublicById(jasa);
    assert.deepEqual([b.transactionType, b.rentalPriceUnit], ["PURCHASE", null]);
    assert.deepEqual([s.transactionType, s.rentalPriceUnit, s.stock], ["RENTAL", "DAY", 4]);
    assert.deepEqual([j.transactionType, j.stock, j.startingPrice, j.mechanism], ["SERVICE", null, null, "RFQ"]);
  });

  test(`${label}: stok nol tetap tampil (katalog bukan ketersediaan)`, async (t) => {
    const { db, repo, vendorId, categoryId } = await mulai(t);
    const id = tambahProduk(db, { vendorId, categoryId, stok: 0 });
    assert.equal(repo.findPublicById(id).stock, 0);
    assert.deepEqual(ids(repo.listPublic({})), [id]);
  });

  // ---------- visibilitas (M02) ----------

  test(`${label}: produk tidak layak publik tersembunyi di SEMUA jalur`, async (t) => {
    const { db, repo, categoryId, produkLama } = await mulaiDenganProdukLama(t);
    const layak = tambahProduk(db, { vendorId: tambahVendor(db, {}), categoryId });
    const vendorPending = tambahVendor(db, {});
    const vendorRejected = tambahVendor(db, {});
    const vendorSuspended = tambahVendor(db, {});
    const pemilikSuspended = tambahVendor(db, {});
    const pemilikBukanVendor = tambahVendor(db, {});
    const pemilikMahasiswa = tambahVendor(db, {});
    const sembunyi = {
      tidakAktif: tambahProduk(db, { vendorId: tambahVendor(db, {}), categoryId, aktif: 0 }),
      vendorPending: tambahProduk(db, { vendorId: vendorPending, categoryId }),
      vendorRejected: tambahProduk(db, { vendorId: vendorRejected, categoryId }),
      vendorSuspended: tambahProduk(db, { vendorId: vendorSuspended, categoryId }),
      pemilikSuspended: tambahProduk(db, { vendorId: pemilikSuspended, categoryId }),
      pemilikBukanVendor: tambahProduk(db, { vendorId: pemilikBukanVendor, categoryId }),
      pemilikMahasiswa: tambahProduk(db, { vendorId: pemilikMahasiswa, categoryId }),
      tipeNull: produkLama,
    };
    // produk tersembunyi lengkap dengan tier, untuk memastikan tier tidak bocor
    for (const id of Object.values(sembunyi)) tambahTier(db, id, 1, null, 5000);
    tambahTier(db, layak, 1, null, 5000);
    db.prepare("UPDATE vendors SET status_verifikasi = 'PENDING' WHERE vendor_id = ?").run(vendorPending);
    db.prepare("UPDATE vendors SET status_verifikasi = 'REJECTED' WHERE vendor_id = ?").run(vendorRejected);
    db.prepare("UPDATE vendors SET status_verifikasi = 'SUSPENDED' WHERE vendor_id = ?").run(vendorSuspended);
    db.prepare("UPDATE users SET status_akun = 'SUSPENDED' WHERE user_id = (SELECT user_id FROM vendors WHERE vendor_id = ?)").run(pemilikSuspended);
    db.prepare("UPDATE users SET role = 'ADMIN' WHERE user_id = (SELECT user_id FROM vendors WHERE vendor_id = ?)").run(pemilikBukanVendor);
    db.prepare("UPDATE users SET role = 'STUDENT' WHERE user_id = (SELECT user_id FROM vendors WHERE vendor_id = ?)").run(pemilikMahasiswa);

    assert.deepEqual(ids(repo.listPublic({})), [layak]);
    assert.equal(repo.listPublic({}).totalItems, 1);
    for (const [nama, id] of Object.entries(sembunyi)) {
      assert.equal(repo.findPublicById(id), null, `detail ${nama}`);
      assert.deepEqual(repo.listPriceTiers(id), [], `tier ${nama}`);
      assert.deepEqual(repo.findMatchingPriceTiers(id, 5), [], `tier cocok ${nama}`);
    }
    assert.equal(repo.listPriceTiers(layak).length, 1);
  });

  test(`${label}: produk lama bertipe NULL dikecualikan walau jenis GOODS`, async (t) => {
    const { db, repo, produkLama } = await mulaiDenganProdukLama(t);
    assert.equal(db.prepare("SELECT transaction_type FROM products WHERE product_id = ?").get(produkLama).transaction_type, null);
    assert.equal(repo.findPublicById(produkLama), null);
    assert.deepEqual(repo.listPublic({}), { rows: [], totalItems: 0 });
  });

  // ---------- pencarian (M04) ----------

  test(`${label}: pencarian mencocokkan nama, spesifikasi, dan nama vendor tanpa membedakan huruf ASCII`, async (t) => {
    const { db, repo, categoryId } = await mulai(t);
    const v1 = tambahVendor(db, { nama: "Maju Jaya" });
    const v2 = tambahVendor(db, { nama: "Sumber Rezeki" });
    const a = tambahProduk(db, { vendorId: v1, categoryId, nama: "Banner Spanduk" });
    const b = tambahProduk(db, { vendorId: v1, categoryId, nama: "Lain", spesifikasi: "bahan SPANDUK tebal" });
    const c = tambahProduk(db, { vendorId: v2, categoryId, nama: "Tenda" });
    tambahProduk(db, { vendorId: v2, categoryId, nama: "Kursi" });

    assert.deepEqual(ids(repo.listPublic({ search: "spanduk", sort: "price_asc" })).sort(), [a, b].sort());
    assert.deepEqual(ids(repo.listPublic({ search: "MAJU" })).sort(), [a, b].sort());
    assert.deepEqual(ids(repo.listPublic({ search: "rezeki" })).length, 2);
    assert.deepEqual(ids(repo.listPublic({ search: "tEnDa" })), [c]);
    assert.equal(repo.listPublic({ search: "tidak-ada" }).totalItems, 0);
  });

  test(`${label}: karakter wildcard LIKE diperlakukan literal`, async (t) => {
    const { db, repo, vendorId, categoryId } = await mulai(t);
    const persen = tambahProduk(db, { vendorId, categoryId, nama: "Diskon 100% hari ini" });
    const angka = tambahProduk(db, { vendorId, categoryId, nama: "Diskon 1000 hari ini" });
    const garis = tambahProduk(db, { vendorId, categoryId, nama: "kode_a1" });
    tambahProduk(db, { vendorId, categoryId, nama: "kodeXa1" });
    const garisMiring = tambahProduk(db, { vendorId, categoryId, nama: "path\\folder" });
    tambahProduk(db, { vendorId, categoryId, nama: "pathXfolder" });

    assert.deepEqual(ids(repo.listPublic({ search: "100%" })), [persen]);
    assert.deepEqual(ids(repo.listPublic({ search: "%" })), [persen]);
    assert.deepEqual(ids(repo.listPublic({ search: "_a1" })), [garis]);
    assert.deepEqual(ids(repo.listPublic({ search: "\\" })), [garisMiring]);
    assert.deepEqual(ids(repo.listPublic({ search: "h\\f" })), [garisMiring]);
    assert.equal(repo.listPublic({ search: "10%0" }).totalItems, 0);
    assert.ok(angka > 0);
  });

  test(`${label}: kutip dan SQL injection hanya menjadi teks pencarian`, async (t) => {
    const { db, repo, vendorId, categoryId } = await mulai(t);
    const aman = tambahProduk(db, { vendorId, categoryId, nama: "Toko O'Brien" });
    tambahProduk(db, { vendorId, categoryId, nama: "Lain" });

    assert.deepEqual(ids(repo.listPublic({ search: "O'Brien" })), [aman]);
    for (const serang of ["'; DROP TABLE products; --", "' OR '1'='1", "\" OR 1=1 --", "x%' ESCAPE '"]) {
      assert.equal(repo.listPublic({ search: serang }).totalItems, 0, serang);
    }
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM products").get().n, 2);
  });

  test(`${label}: LIKE hanya tidak membedakan huruf ASCII (huruf non-ASCII dibedakan)`, async (t) => {
    const { db, repo, vendorId, categoryId } = await mulai(t);
    const id = tambahProduk(db, { vendorId, categoryId, nama: "Café Bar" });
    assert.deepEqual(ids(repo.listPublic({ search: "café" })), [id]);
    assert.deepEqual(ids(repo.listPublic({ search: "CAFé" })), [id]);
    assert.equal(repo.listPublic({ search: "CAFÉ" }).totalItems, 0);
  });

  // ---------- filter (M04) ----------

  test(`${label}: filter digabung dengan AND dan total mengikuti filter`, async (t) => {
    const { db, repo } = await mulai(t);
    const v1 = tambahVendor(db, {});
    const v2 = tambahVendor(db, {});
    const k1 = tambahKategori(db, "K1");
    const k2 = tambahKategori(db, "K2");
    const p1 = tambahProduk(db, { vendorId: v1, categoryId: k1, tipe: "PURCHASE", mekanisme: "TIERED" });
    const p2 = tambahProduk(db, { vendorId: v1, categoryId: k2, tipe: "RENTAL", mekanisme: "TIERED" });
    const p3 = tambahProduk(db, { vendorId: v2, categoryId: k1, tipe: "SERVICE", mekanisme: "RFQ", hargaMulai: null });
    const p4 = tambahProduk(db, { vendorId: v2, categoryId: k2, tipe: "PURCHASE", mekanisme: "RFQ" });
    const semua = [p1, p2, p3, p4];

    const cek = (opsi, harapan) => {
      const h = repo.listPublic({ ...opsi, sort: "price_asc" });
      assert.deepEqual(ids(h).sort((a, b) => a - b), harapan, JSON.stringify(opsi));
      assert.equal(h.totalItems, harapan.length, JSON.stringify(opsi));
    };

    cek({}, semua);
    cek({ categoryId: k1 }, [p1, p3]);
    cek({ vendorId: v2 }, [p3, p4]);
    cek({ transactionType: "PURCHASE" }, [p1, p4]);
    cek({ transactionType: "RENTAL" }, [p2]);
    cek({ transactionType: "SERVICE" }, [p3]);
    cek({ mechanism: "RFQ" }, [p3, p4]);
    cek({ mechanism: "TIERED" }, [p1, p2]);
    cek({ categoryId: k1, vendorId: v1 }, [p1]);
    cek({ categoryId: k2, transactionType: "PURCHASE", mechanism: "RFQ", vendorId: v2 }, [p4]);
    cek({ categoryId: k1, transactionType: "RENTAL" }, []);
    cek({ vendorId: 99999 }, []);
  });

  test(`${label}: filter pada produk tersembunyi tidak membocorkan`, async (t) => {
    const { db, repo, categoryId } = await mulai(t);
    const pending = tambahVendor(db, { status: "PENDING" });
    tambahProduk(db, { vendorId: pending, categoryId });
    assert.deepEqual(repo.listPublic({ vendorId: pending }), { rows: [], totalItems: 0 });
    assert.deepEqual(repo.listPublic({ categoryId }), { rows: [], totalItems: 0 });
  });

  // ---------- paginasi (M05) ----------

  test(`${label}: paginasi stabil, total konsisten, halaman di luar jangkauan kosong dengan total tetap`, async (t) => {
    const { db, repo, vendorId, categoryId } = await mulai(t);
    const semua = [];
    for (let i = 0; i < 5; i += 1) semua.push(tambahProduk(db, { vendorId, categoryId }));

    const halaman = (offset) => repo.listPublic({ limit: 2, offset, sort: "newest" });
    const p1 = halaman(0), p2 = halaman(2), p3 = halaman(4), p4 = halaman(6), p5 = halaman(1000);

    assert.deepEqual([p1.rows.length, p2.rows.length, p3.rows.length, p4.rows.length, p5.rows.length], [2, 2, 1, 0, 0]);
    for (const p of [p1, p2, p3, p4, p5]) assert.equal(p.totalItems, 5);
    const gabung = [...ids(p1), ...ids(p2), ...ids(p3)];
    assert.equal(new Set(gabung).size, 5, "tidak ada duplikat atau terlewat");
    assert.deepEqual([...gabung].sort((a, b) => a - b), semua);
  });

  test(`${label}: limit lebih besar dari total mengembalikan semua`, async (t) => {
    const { db, repo, vendorId, categoryId } = await mulai(t);
    tambahProduk(db, { vendorId, categoryId });
    tambahProduk(db, { vendorId, categoryId });
    const h = repo.listPublic({ limit: 100, offset: 0 });
    assert.equal(h.rows.length, 2);
    assert.equal(h.totalItems, 2);
  });

  test(`${label}: tanpa opsi memakai bawaan (newest, limit 20, offset 0)`, async (t) => {
    const { db, repo, vendorId, categoryId } = await mulai(t);
    for (let i = 0; i < 25; i += 1) tambahProduk(db, { vendorId, categoryId });
    const h = repo.listPublic();
    assert.equal(h.rows.length, 20);
    assert.equal(h.totalItems, 25);
    assert.deepEqual(repo.listPublic({}), h);
  });

  // ---------- urutan (M05) ----------

  test(`${label}: newest = terakhir diperbarui, tie-break product_id turun`, async (t) => {
    const { db, repo, vendorId, categoryId } = await mulai(t);
    const lama = tambahProduk(db, { vendorId, categoryId, updatedAt: "2026-01-01T00:00:00Z" });
    const baru = tambahProduk(db, { vendorId, categoryId, updatedAt: "2026-12-01T00:00:00Z" });
    const kembar1 = tambahProduk(db, { vendorId, categoryId, updatedAt: "2026-06-01T00:00:00Z" });
    const kembar2 = tambahProduk(db, { vendorId, categoryId, updatedAt: "2026-06-01T00:00:00Z" });

    assert.deepEqual(ids(repo.listPublic({ sort: "newest" })), [baru, kembar2, kembar1, lama]);
    assert.deepEqual(ids(repo.listPublic({})), [baru, kembar2, kembar1, lama]);
  });

  test(`${label}: urutan harga menaruh NULL paling akhir di kedua arah, tie-break product_id naik`, async (t) => {
    const { db, repo, vendorId, categoryId } = await mulai(t);
    const murah = tambahProduk(db, { vendorId, categoryId, hargaMulai: 1000 });
    const nol = tambahProduk(db, { vendorId, categoryId, hargaMulai: 0 });
    const mahal = tambahProduk(db, { vendorId, categoryId, hargaMulai: 9000 });
    const kembar1 = tambahProduk(db, { vendorId, categoryId, hargaMulai: 1000 });
    const kosong1 = tambahProduk(db, { vendorId, categoryId, tipe: "SERVICE", mekanisme: "RFQ", hargaMulai: null });
    const kosong2 = tambahProduk(db, { vendorId, categoryId, tipe: "SERVICE", mekanisme: "RFQ", hargaMulai: null });

    assert.deepEqual(ids(repo.listPublic({ sort: "price_asc" })), [nol, murah, kembar1, mahal, kosong1, kosong2]);
    assert.deepEqual(ids(repo.listPublic({ sort: "price_desc" })), [mahal, murah, kembar1, nol, kosong1, kosong2]);
  });

  test(`${label}: urutan harga tetap konsisten lintas halaman`, async (t) => {
    const { db, repo, vendorId, categoryId } = await mulai(t);
    for (const harga of [500, null, 500, 100, null, 900, 100]) {
      tambahProduk(db, { vendorId, categoryId, hargaMulai: harga, mekanisme: harga === null ? "RFQ" : "TIERED", tipe: harga === null ? "SERVICE" : "PURCHASE" });
    }
    for (const sort of ["price_asc", "price_desc"]) {
      const utuh = ids(repo.listPublic({ sort, limit: 100 }));
      const potong = [0, 3, 6].flatMap((offset) => ids(repo.listPublic({ sort, limit: 3, offset })));
      assert.deepEqual(potong, utuh, sort);
    }
  });

  // ---------- snapshot dan transaksi ----------

  test(`${label}: listPublic memakai tepat satu statement untuk total dan halaman`, async (t) => {
    const db = await buat(t);
    const { vendorId, categoryId } = siapkanDasar(db);
    tambahProduk(db, { vendorId, categoryId });
    let panggilanBaca = 0;
    const asli = db.prepare.bind(db);
    const bungkus = new Proxy(db, {
      get(target, prop) {
        if (prop === "prepare") {
          return (sql) => {
            const stmt = asli(sql);
            return new Proxy(stmt, {
              get(s, p) {
                if (p === "all" || p === "get") {
                  return (...a) => { panggilanBaca += 1; return s[p](...a); };
                }
                const nilai = s[p];
                return typeof nilai === "function" ? nilai.bind(s) : nilai;
              },
            });
          };
        }
        const nilai = target[prop];
        return typeof nilai === "function" ? nilai.bind(target) : nilai;
      },
    });
    const repo = createProductsRepository(bungkus);
    panggilanBaca = 0;
    repo.listPublic({ search: "x", limit: 5, offset: 0 });
    assert.equal(panggilanBaca, 1);
  });

  test(`${label}: aman dipanggil di dalam transaksi baca milik service (tanpa transaksi bersarang)`, async (t) => {
    const { db, repo, vendorId, categoryId } = await mulai(t);
    const id = tambahProduk(db, { vendorId, categoryId });
    tambahTier(db, id, 1, null, 1000);

    db.exec("BEGIN");
    try {
      assert.equal(db.isTransaction, true);
      assert.equal(repo.listPublic({}).totalItems, 1);
      assert.ok(repo.findPublicById(id));
      assert.equal(repo.listPriceTiers(id).length, 1);
      assert.equal(repo.findMatchingPriceTiers(id, 3).length, 1);
      assert.equal(db.isTransaction, true, "repository tidak boleh menutup transaksi pemanggil");
    } finally {
      db.exec("ROLLBACK");
    }
    assert.equal(db.isTransaction, false);
  });

  test(`${label}: repository tidak pernah membuka transaksi sendiri dan tidak menulis`, async (t) => {
    const { db, repo, vendorId, categoryId } = await mulai(t);
    const id = tambahProduk(db, { vendorId, categoryId });
    tambahTier(db, id, 1, null, 1000);
    const sebelum = db.prepare("SELECT (SELECT COUNT(*) FROM products) AS p, (SELECT COUNT(*) FROM price_tiers) AS t, (SELECT updated_at FROM products WHERE product_id = ?) AS u").get(id);

    repo.listPublic({});
    repo.findPublicById(id);
    repo.listPriceTiers(id);
    repo.findMatchingPriceTiers(id, 1);

    assert.equal(db.isTransaction, false);
    const sesudah = db.prepare("SELECT (SELECT COUNT(*) FROM products) AS p, (SELECT COUNT(*) FROM price_tiers) AS t, (SELECT updated_at FROM products WHERE product_id = ?) AS u").get(id);
    assert.deepEqual({ ...sesudah }, { ...sebelum });
  });

  // ---------- tier (M07, M09, M13) ----------

  test(`${label}: listPriceTiers urut minQty, maxQty null berarti tanpa batas`, async (t) => {
    const { db, repo, vendorId, categoryId } = await mulai(t);
    const id = tambahProduk(db, { vendorId, categoryId, minOrder: 10 });
    tambahTier(db, id, 10, 49, 25000);
    tambahTier(db, id, 50, 99, 22000);
    tambahTier(db, id, 100, null, 20000);

    assert.deepEqual(repo.listPriceTiers(id), [
      { minQty: 10, maxQty: 49, unitPrice: 25000 },
      { minQty: 50, maxQty: 99, unitPrice: 22000 },
      { minQty: 100, maxQty: null, unitPrice: 20000 },
    ]);
    for (const t of repo.listPriceTiers(id)) {
      assert.equal(Object.getPrototypeOf(t), Object.prototype);
      assert.deepEqual(Object.keys(t), ["minQty", "maxQty", "unitPrice"]);
    }
  });

  test(`${label}: produk RFQ selalu mengembalikan tier kosong walau ada baris tier lama`, async (t) => {
    const { db, repo, vendorId, categoryId } = await mulai(t);
    const rfq = tambahProduk(db, { vendorId, categoryId, tipe: "SERVICE", mekanisme: "RFQ", hargaMulai: null });
    tambahTier(db, rfq, 1, null, 7000);
    assert.deepEqual(repo.listPriceTiers(rfq), []);
    assert.deepEqual(repo.findMatchingPriceTiers(rfq, 5), []);
    assert.ok(repo.findPublicById(rfq), "produknya sendiri tetap tampil");
  });

  test(`${label}: produk TIERED tanpa tier mengembalikan array kosong`, async (t) => {
    const { db, repo, vendorId, categoryId } = await mulai(t);
    const id = tambahProduk(db, { vendorId, categoryId, tieredDraft: true });
    assert.deepEqual(repo.listPriceTiers(id), []);
    assert.deepEqual(repo.findMatchingPriceTiers(id, 5), []);
  });

  test(`${label}: batas bawah dan atas tier inklusif, tier terbuka tanpa batas atas`, async (t) => {
    const { db, repo, vendorId, categoryId } = await mulai(t);
    const id = tambahProduk(db, { vendorId, categoryId, minOrder: 10 });
    tambahTier(db, id, 10, 49, 25000);
    tambahTier(db, id, 50, 99, 22000);
    tambahTier(db, id, 100, null, 20000);
    const harga = (qty) => repo.findMatchingPriceTiers(id, qty).map((t) => t.unitPrice);

    assert.deepEqual(harga(1), []);
    assert.deepEqual(harga(9), []);
    assert.deepEqual(harga(10), [25000]);
    assert.deepEqual(harga(49), [25000]);
    assert.deepEqual(harga(50), [22000]);
    assert.deepEqual(harga(99), [22000]);
    assert.deepEqual(harga(100), [20000]);
    assert.deepEqual(harga(1_000_000), [20000]);
    assert.deepEqual(harga(Number.MAX_SAFE_INTEGER), [20000]);
  });

  test(`${label}: tier yang tumpang tindih mengembalikan dua baris, tidak memilih diam-diam`, async (t) => {
    const { db, repo, vendorId, categoryId } = await mulai(t);
    const id = tambahProduk(db, { vendorId, categoryId });
    const { sql } = db.prepare(
      "SELECT sql FROM sqlite_schema WHERE type = 'trigger' AND name = 'trg_price_tiers_insert_guard'"
    ).get();
    const { sql: moderationSql } = db.prepare(
      "SELECT sql FROM sqlite_schema WHERE type = 'trigger' AND name = 'trg_products_moderation_update_guard'"
    ).get();
    db.exec("DROP TRIGGER trg_price_tiers_insert_guard");
    db.exec("DROP TRIGGER trg_products_moderation_update_guard");
    try {
      tambahTier(db, id, 1, 60, 3000);
      tambahTier(db, id, 50, null, 2000);
      tambahTier(db, id, 55, 58, 2500);
      db.prepare("UPDATE products SET is_active = 1, moderation_status = 'UNLOCKED' WHERE product_id = ?").run(id);
    } finally {
      db.exec(sql);
      db.exec(moderationSql);
    }

    assert.equal(repo.findPublicById(id), null);
    assert.deepEqual(repo.listPriceTiers(id), []);
    assert.deepEqual(repo.findMatchingPriceTiers(id, 56), []);
    db.exec("PRAGMA user_version=2");
    const legacy = createProductsRepository(db);
    assert.deepEqual(legacy.findMatchingPriceTiers(id, 10).map((t) => t.unitPrice), [3000]);
    const kembar = legacy.findMatchingPriceTiers(id, 56);
    assert.equal(kembar.length, 2, "dibatasi LIMIT 2");
    assert.deepEqual(kembar.map((t) => t.minQty), [1, 50]);
    assert.equal(legacy.findMatchingPriceTiers(id, 70).length, 1 + 0);
  });

  test(`${label}: tier milik produk lain tidak tercampur`, async (t) => {
    const { db, repo, vendorId, categoryId } = await mulai(t);
    const a = tambahProduk(db, { vendorId, categoryId });
    const b = tambahProduk(db, { vendorId, categoryId });
    tambahTier(db, a, 1, null, 111);
    tambahTier(db, b, 1, null, 222);
    assert.deepEqual(repo.listPriceTiers(a).map((t) => t.unitPrice), [111]);
    assert.deepEqual(repo.findMatchingPriceTiers(b, 5).map((t) => t.unitPrice), [222]);
  });

  test(`${label}: tier produk RENTAL terbaca (harga per hari ditentukan service)`, async (t) => {
    const { db, repo, vendorId, categoryId } = await mulai(t);
    const sewa = tambahProduk(db, { vendorId, categoryId, tipe: "RENTAL" });
    tambahTier(db, sewa, 1, 4, 150000);
    tambahTier(db, sewa, 5, null, 135000);
    assert.deepEqual(repo.findMatchingPriceTiers(sewa, 3).map((t) => t.unitPrice), [150000]);
    assert.deepEqual(repo.findMatchingPriceTiers(sewa, 5).map((t) => t.unitPrice), [135000]);
  });

  test(`${label}: SERVICE TIERED memakai tier harga nol dengan stok null`, async (t) => {
    const { db, repo, vendorId, categoryId } = await mulai(t);
    const jasa = tambahProduk(db, { vendorId, categoryId, tipe: "SERVICE", hargaMulai: 0 });
    tambahTier(db, jasa, 1, null, 0);

    assert.equal(repo.findPublicById(jasa).stock, null);
    assert.deepEqual(repo.findMatchingPriceTiers(jasa, 1), [{ minQty: 1, maxQty: null, unitPrice: 0 }]);
  });

  // ---------- input tidak valid ----------

  test(`${label}: ID dan qty tidak valid mengembalikan null atau array kosong tanpa error`, async (t) => {
    const { db, repo, vendorId, categoryId } = await mulai(t);
    const id = tambahProduk(db, { vendorId, categoryId });
    tambahTier(db, id, 1, null, 100);
    for (const salah of [0, -1, 1.5, NaN, Infinity, "1", "1 OR 1=1", null, undefined, {}, [], true, 2 ** 53]) {
      assert.equal(repo.findPublicById(salah), null, String(salah));
      assert.deepEqual(repo.listPriceTiers(salah), [], String(salah));
      assert.deepEqual(repo.findMatchingPriceTiers(salah, 1), [], String(salah));
      assert.deepEqual(repo.findMatchingPriceTiers(id, salah), [], `qty ${String(salah)}`);
    }
    assert.equal(repo.findPublicById(9999), null);
  });

  test(`${label}: opsi listPublic yang tidak valid ditolak dengan TypeError`, async (t) => {
    const { repo } = await mulai(t);
    assert.throws(() => repo.listPublic([]), TypeError);
    const salah = [
      { search: "" }, { search: 5 }, { categoryId: 0 }, { categoryId: "1" }, { categoryId: 1.5 },
      { vendorId: -1 }, { vendorId: "1; DROP TABLE products" }, { transactionType: "LAIN" },
      { transactionType: "purchase" }, { mechanism: "FIXED" }, { sort: "harga" },
      { sort: "id; DROP TABLE products" }, { limit: 0 }, { limit: -5 }, { limit: 1.5 }, { limit: "20" },
      { offset: -1 }, { offset: 1.5 }, { offset: "0" }, "bukan objek", 5,
    ];
    for (const opsi of salah) {
      assert.throws(() => repo.listPublic(opsi), TypeError, JSON.stringify(opsi));
    }
    // null/undefined berarti tidak diisi
    assert.doesNotThrow(() => repo.listPublic({ search: null, categoryId: undefined, sort: null }));
  });

  test(`${label}: opsi tidak dikenal diabaikan dan tidak masuk ke SQL`, async (t) => {
    const { db, repo, vendorId, categoryId } = await mulai(t);
    tambahProduk(db, { vendorId, categoryId });
    const h = repo.listPublic({ bebas: "'; DROP TABLE products; --", limit: 5 });
    assert.equal(h.totalItems, 1);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM products").get().n, 1);
  });

  test(`${label}: vendor yang sama dengan banyak pemilik user tidak menggandakan baris`, async (t) => {
    const { db, repo, categoryId } = await mulai(t);
    tambahUser(db, { email: "tambahan@example.com" });
    const v = tambahVendor(db, {});
    tambahProduk(db, { vendorId: v, categoryId });
    const h = repo.listPublic({});
    assert.equal(h.rows.length, 1);
    assert.equal(h.totalItems, 1);
  });
}

test("snapshot WAL: daftar, detail dan tier konsisten jika penulis lain commit", async () => {
  const folder = mkdtempSync(join(tmpdir(), "es-katalog-wal-"));
  const lokasi = join(folder, "katalog.db");
  let reader;
  let writer;
  try {
    reader = new DatabaseSync(lokasi);
    assert.equal(reader.prepare("PRAGMA journal_mode = WAL").get().journal_mode, "wal");
    await migrateDatabase(reader);
    const dasar = siapkanDasar(reader);
    const id = tambahProduk(reader, dasar);
    const tierId = tambahTier(reader, id, 1, null, 1000);
    writer = new DatabaseSync(lokasi);
    const repo = createProductsRepository(reader);
    const { sql: publishedUpdateSql } = reader.prepare(
      "SELECT sql FROM sqlite_schema WHERE type = 'trigger' AND name = 'trg_price_tiers_published_update_guard'"
    ).get();
    reader.exec("DROP TRIGGER trg_price_tiers_published_update_guard");

    reader.exec("BEGIN DEFERRED");
    try {
      assert.deepEqual(ids(repo.listPublic()), [id]);
      writer.exec("BEGIN IMMEDIATE");
      try {
        tambahProduk(writer, dasar);
        writer.prepare("UPDATE products SET is_active=0 WHERE product_id=?").run(id);
        assert.equal(writer.prepare("UPDATE price_tiers SET harga_satuan = 2000 WHERE tier_id = ?").run(tierId).changes, 1);
        writer.prepare("UPDATE products SET is_active=1, harga_mulai=2000 WHERE product_id=?").run(id);
        writer.exec("COMMIT");
      } finally {
        if (writer.isTransaction) writer.exec("ROLLBACK");
      }

      assert.deepEqual(repo.listPublic({ offset: 1 }), { rows: [], totalItems: 1 });
      assert.equal(repo.findPublicById(id).id, id);
      assert.equal(repo.listPriceTiers(id)[0].unitPrice, 1000);
      assert.equal(repo.findMatchingPriceTiers(id, 1)[0].unitPrice, 1000);
    } finally {
      reader.exec("ROLLBACK");
    }

    assert.equal(repo.listPublic({ offset: 1 }).totalItems, 2);
    assert.equal(repo.listPublic({ offset: 1 }).rows.length, 1);
    assert.equal(repo.listPriceTiers(id)[0].unitPrice, 2000);
    reader.exec(publishedUpdateSql);
  } finally {
    writer?.close();
    reader?.close();
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
