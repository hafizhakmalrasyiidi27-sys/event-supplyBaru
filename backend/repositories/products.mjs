import { publicEligibilitySql } from './public-product-eligibility.mjs';
// Repository katalog produk publik (kontrak Marketplace API v1.0, Section 8).
//
// Aturan yang dijaga di sini:
// - Hanya membaca. Tidak membuka transaksi (tidak ada BEGIN/COMMIT), jadi aman
//   dipanggil di dalam withReadSnapshot milik service tanpa transaksi bersarang.
// - Semua nilai variabel lewat parameter terikat. Bagian ORDER BY dipilih dari
//   daftar tetap, bukan dari input.
// - Semua jalur produk memakai predikat visibilitas yang SAMA (PUBLIC_WHERE).
//   Produk yang disembunyikan tampil sama seperti produk yang tidak ada.
// - Mengembalikan baris ternormalisasi (alias camelCase), bukan DTO HTTP.

const TIPE_TRANSAKSI = new Set(["PURCHASE", "RENTAL", "SERVICE"]);
const MEKANISME = new Set(["TIERED", "RFQ"]);
const URUTAN = new Set(["newest", "price_asc", "price_desc"]);

function idValid(nilai) {
  return Number.isSafeInteger(nilai) && nilai > 0;
}

// Predikat visibilitas publik. Harus identik dengan Section 3 kontrak.
const PUBLIC_FROM = `
  FROM products p
  JOIN vendors v ON v.vendor_id = p.vendor_id
  JOIN users u ON u.user_id = v.user_id
  JOIN categories c ON c.category_id = p.category_id`;

const PUBLIC_WHERE = `
  p.is_active = 1
  AND v.status_verifikasi = 'VERIFIED'
  AND u.status_akun = 'ACTIVE'
  AND u.role = 'VENDOR'
  AND p.transaction_type IN ('PURCHASE', 'RENTAL', 'SERVICE')`;

const KOLOM_PRODUK = `
  p.product_id        AS id,
  p.nama              AS name,
  p.spesifikasi       AS description,
  c.category_id       AS categoryId,
  c.nama              AS categoryName,
  v.vendor_id         AS vendorId,
  v.nama_vendor       AS vendorName,
  v.status_verifikasi AS verificationStatus,
  p.transaction_type  AS transactionType,
  p.mekanisme         AS mechanism,
  p.satuan            AS unit,
  p.min_order         AS minOrder,
  p.harga_mulai       AS startingPrice,
  p.stok              AS stock,
  p.rental_price_unit AS rentalPriceUnit`;

const NAMA_KOLOM = [
  "id", "name", "description", "categoryId", "categoryName", "vendorId",
  "vendorName", "verificationStatus", "transactionType", "mechanism", "unit",
  "minOrder", "startingPrice", "stock", "rentalPriceUnit",
];

// Pilihan urutan tetap. `awalan` dipakai agar urutan yang sama bisa dipasang di
// subquery (tanpa awalan) dan di query luar (awalan "pg.").
// newest = terakhir diperbarui (skema belum punya waktu pembuatan produk).
// Harga NULL selalu paling akhir di kedua arah; tie-break product_id ASC.
function urutanSql(sort, awalan) {
  switch (sort) {
    case "price_asc":
      return `${awalan}startingPrice IS NULL ASC, ${awalan}startingPrice ASC, ${awalan}id ASC`;
    case "price_desc":
      return `${awalan}startingPrice IS NULL ASC, ${awalan}startingPrice DESC, ${awalan}id ASC`;
    default:
      return `${awalan}updatedAt DESC, ${awalan}id DESC`;
  }
}

// Membuat LIKE bersifat literal: %, _ dan karakter escape diberi awalan backslash.
function escapeLike(teks) {
  return teks.replace(/[\\%_]/g, "\\$&");
}

function petakanProduk(baris) {
  const hasil = {};
  for (const nama of NAMA_KOLOM) hasil[nama] = baris[nama];
  return hasil;
}

function petakanTier(baris) {
  return { minQty: baris.minQty, maxQty: baris.maxQty, unitPrice: baris.unitPrice };
}

function periksaOpsi(opsi) {
  const o = opsi ?? {};
  if (typeof o !== "object" || Array.isArray(o)) {
    throw new TypeError("Opsi listPublic harus berupa objek");
  }
  const ada = (nilai) => nilai !== undefined && nilai !== null;

  const hasil = { sort: "newest", limit: 20, offset: 0 };

  if (ada(o.search)) {
    if (typeof o.search !== "string" || o.search.length === 0) {
      throw new TypeError("search tidak valid");
    }
    hasil.search = o.search;
  }
  for (const kunci of ["categoryId", "vendorId"]) {
    if (ada(o[kunci])) {
      if (!idValid(o[kunci])) throw new TypeError(`${kunci} tidak valid`);
      hasil[kunci] = o[kunci];
    }
  }
  if (ada(o.transactionType)) {
    if (!TIPE_TRANSAKSI.has(o.transactionType)) throw new TypeError("transactionType tidak valid");
    hasil.transactionType = o.transactionType;
  }
  if (ada(o.mechanism)) {
    if (!MEKANISME.has(o.mechanism)) throw new TypeError("mechanism tidak valid");
    hasil.mechanism = o.mechanism;
  }
  if (ada(o.sort)) {
    if (!URUTAN.has(o.sort)) throw new TypeError("sort tidak valid");
    hasil.sort = o.sort;
  }
  if (ada(o.limit)) {
    if (!idValid(o.limit)) throw new TypeError("limit tidak valid");
    hasil.limit = o.limit;
  }
  if (ada(o.offset)) {
    if (!Number.isSafeInteger(o.offset) || o.offset < 0) throw new TypeError("offset tidak valid");
    hasil.offset = o.offset;
  }
  return hasil;
}

export function createProductsRepository(db) {
  if (!db || typeof db.prepare !== "function") {
    throw new TypeError("Repository membutuhkan instance database");
  }

  const eligibility = db.prepare('PRAGMA user_version').get().user_version === 3
    ? `p.product_id IN (SELECT product_id FROM (${publicEligibilitySql}))` : PUBLIC_WHERE;
  const cariPublik = db.prepare(
    `SELECT ${KOLOM_PRODUK}
     ${PUBLIC_FROM}
     WHERE ${eligibility} AND p.product_id = ?`
  );

  // Tier hanya terbaca lewat produk publik yang TIERED, supaya pemanggil lain
  // di masa depan tidak bisa membocorkan tier produk tersembunyi atau produk RFQ.
  const DARI_TIER = `
    FROM price_tiers t
    JOIN products p ON p.product_id = t.product_id
    JOIN vendors v ON v.vendor_id = p.vendor_id
    JOIN users u ON u.user_id = v.user_id
    JOIN categories c ON c.category_id = p.category_id
    WHERE ${eligibility}
      AND p.mekanisme = 'TIERED'
      AND p.product_id = ?`;

  const daftarTier = db.prepare(
    `SELECT t.min_qty AS minQty, t.max_qty AS maxQty, t.harga_satuan AS unitPrice
     ${DARI_TIER}
     ORDER BY t.min_qty ASC, t.tier_id ASC`
  );

  // LIMIT 2 cukup: 0 = tidak ada, 1 = tepat satu, 2 = konflik (service memutuskan).
  const tierCocok = db.prepare(
    `SELECT t.min_qty AS minQty, t.max_qty AS maxQty, t.harga_satuan AS unitPrice
     ${DARI_TIER}
       AND t.min_qty <= ?
       AND (t.max_qty IS NULL OR t.max_qty >= ?)
     ORDER BY t.min_qty ASC, t.tier_id ASC
     LIMIT 2`
  );

  const cacheQuery = new Map();

  function queryDaftar(opsi) {
    const kunci = [
      opsi.search !== undefined, opsi.categoryId !== undefined, opsi.vendorId !== undefined,
      opsi.transactionType !== undefined, opsi.mechanism !== undefined, opsi.sort,
    ].join("|");
    let stmt = cacheQuery.get(kunci);
    if (stmt) return stmt;

    const syarat = [eligibility];
    if (opsi.search !== undefined) {
      syarat.push(
        `(p.nama LIKE ? ESCAPE '\\' OR p.spesifikasi LIKE ? ESCAPE '\\' OR v.nama_vendor LIKE ? ESCAPE '\\')`
      );
    }
    if (opsi.categoryId !== undefined) syarat.push("p.category_id = ?");
    if (opsi.vendorId !== undefined) syarat.push("p.vendor_id = ?");
    if (opsi.transactionType !== undefined) syarat.push("p.transaction_type = ?");
    if (opsi.mechanism !== undefined) syarat.push("p.mekanisme = ?");

    // SATU statement: total dan halaman dihitung dari snapshot yang sama, tanpa
    // transaksi sendiri. LEFT JOIN menjamin total tetap kembali walau halaman kosong.
    stmt = db.prepare(
      `WITH filtered AS (
         SELECT ${KOLOM_PRODUK}, p.updated_at AS updatedAt
         ${PUBLIC_FROM}
         WHERE ${syarat.join("\n AND ")}
       ),
       total AS (SELECT COUNT(*) AS totalItems FROM filtered)
       SELECT total.totalItems, ${NAMA_KOLOM.map((nama) => `pg.${nama}`).join(", ")}
       FROM total
       LEFT JOIN (
         SELECT ${NAMA_KOLOM.join(", ")}, updatedAt
         FROM filtered ORDER BY ${urutanSql(opsi.sort, "")} LIMIT ? OFFSET ?
       ) AS pg ON 1
       ORDER BY ${urutanSql(opsi.sort, "pg.")}`
    );
    cacheQuery.set(kunci, stmt);
    return stmt;
  }

  function listPublic(opsi) {
    const o = periksaOpsi(opsi);
    const param = [];
    if (o.search !== undefined) {
      const pola = `%${escapeLike(o.search)}%`;
      param.push(pola, pola, pola);
    }
    if (o.categoryId !== undefined) param.push(o.categoryId);
    if (o.vendorId !== undefined) param.push(o.vendorId);
    if (o.transactionType !== undefined) param.push(o.transactionType);
    if (o.mechanism !== undefined) param.push(o.mechanism);
    param.push(o.limit, o.offset);

    const baris = queryDaftar(o).all(...param);
    const totalItems = baris.length > 0 ? baris[0].totalItems : 0;
    const rows = baris.filter((b) => b.id !== null).map(petakanProduk);
    return { rows, totalItems };
  }

  function findPublicById(productId) {
    if (!idValid(productId)) return null;
    const baris = cariPublik.get(productId);
    return baris ? petakanProduk(baris) : null;
  }

  function listPriceTiers(productId) {
    if (!idValid(productId)) return [];
    return daftarTier.all(productId).map(petakanTier);
  }

  function findMatchingPriceTiers(productId, qty) {
    if (!idValid(productId) || !idValid(qty)) return [];
    return tierCocok.all(productId, qty, qty).map(petakanTier);
  }

  return Object.freeze({ listPublic, findPublicById, listPriceTiers, findMatchingPriceTiers });
}
