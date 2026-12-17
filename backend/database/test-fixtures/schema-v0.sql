CREATE TABLE IF NOT EXISTS users (
  user_id       INTEGER PRIMARY KEY AUTOINCREMENT,
  nama          TEXT    NOT NULL,
  email         TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT    NOT NULL,
  no_hp         TEXT,
  role          TEXT    NOT NULL CHECK (role IN ('ADMIN', 'VENDOR', 'STUDENT')),
  status_akun   TEXT    NOT NULL DEFAULT 'ACTIVE' CHECK (status_akun IN ('ACTIVE', 'SUSPENDED')),
  created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  last_login_at TEXT
);

CREATE TABLE IF NOT EXISTS categories (
  category_id INTEGER PRIMARY KEY AUTOINCREMENT,
  nama        TEXT NOT NULL UNIQUE,
  deskripsi   TEXT
);

CREATE TABLE IF NOT EXISTS vendors (
  vendor_id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id           INTEGER NOT NULL UNIQUE REFERENCES users (user_id),
  nama_vendor       TEXT    NOT NULL,
  alamat            TEXT,
  deskripsi         TEXT,
  status_verifikasi TEXT    NOT NULL DEFAULT 'PENDING' CHECK (status_verifikasi IN ('PENDING', 'VERIFIED', 'REJECTED', 'SUSPENDED')),
  bukti_supplier    TEXT,
  verified_by       INTEGER REFERENCES users (user_id),
  verified_at       TEXT
);

CREATE TABLE IF NOT EXISTS products (
  product_id  INTEGER PRIMARY KEY AUTOINCREMENT,
  vendor_id   INTEGER NOT NULL REFERENCES vendors (vendor_id),
  category_id INTEGER NOT NULL REFERENCES categories (category_id),
  nama        TEXT    NOT NULL,
  spesifikasi TEXT,
  satuan      TEXT    NOT NULL,
  mekanisme   TEXT    NOT NULL CHECK (mekanisme IN ('TIERED', 'RFQ')),
  jenis       TEXT    NOT NULL CHECK (jenis IN ('GOODS', 'SERVICE')),
  min_order   INTEGER NOT NULL DEFAULT 1 CHECK (min_order > 0),
  harga_mulai INTEGER CHECK (harga_mulai IS NULL OR harga_mulai >= 0),
  stok        INTEGER,
  is_active   INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  CHECK (
    (jenis = 'GOODS'   AND stok IS NOT NULL AND stok >= 0) OR
    (jenis = 'SERVICE' AND stok IS NULL)
  )
);

CREATE TABLE IF NOT EXISTS price_tiers (
  tier_id      INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id   INTEGER NOT NULL REFERENCES products (product_id),
  min_qty      INTEGER NOT NULL CHECK (min_qty > 0),
  max_qty      INTEGER CHECK (max_qty IS NULL OR max_qty >= min_qty),
  harga_satuan INTEGER NOT NULL CHECK (harga_satuan >= 0),
  UNIQUE (product_id, min_qty)
);

CREATE TABLE IF NOT EXISTS sessions (
  session_id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users (user_id),
  token_hash TEXT    NOT NULL UNIQUE,
  purpose    TEXT    NOT NULL CHECK (purpose IN ('LOGIN', 'RESET')),
  expires_at TEXT    NOT NULL,
  revoked_at TEXT
);

CREATE TABLE IF NOT EXISTS activity_logs (
  log_id         INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id       INTEGER REFERENCES users (user_id),
  target_user_id INTEGER REFERENCES users (user_id),
  action         TEXT    NOT NULL,
  result         TEXT    NOT NULL,
  created_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE IF NOT EXISTS procurement_lists (
  list_id       INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL REFERENCES users (user_id),
  nama_event    TEXT    NOT NULL,
  organisasi    TEXT,
  tanggal_event TEXT,
  lokasi        TEXT,
  anggaran      INTEGER CHECK (anggaran IS NULL OR anggaran >= 0),
  status        TEXT    NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'SUBMITTED'))
);

CREATE TABLE IF NOT EXISTS procurement_items (
  item_id               INTEGER PRIMARY KEY AUTOINCREMENT,
  list_id               INTEGER NOT NULL REFERENCES procurement_lists (list_id),
  product_id            INTEGER NOT NULL REFERENCES products (product_id),
  qty                   INTEGER NOT NULL CHECK (qty > 0),
  spesifikasi_custom    TEXT,
  estimasi_harga_satuan INTEGER CHECK (estimasi_harga_satuan IS NULL OR estimasi_harga_satuan >= 0)
);

CREATE TABLE IF NOT EXISTS orders (
  order_id           INTEGER PRIMARY KEY AUTOINCREMENT,
  list_id            INTEGER NOT NULL REFERENCES procurement_lists (list_id),
  vendor_id          INTEGER NOT NULL REFERENCES vendors (vendor_id),
  kode_order         TEXT    NOT NULL UNIQUE,
  status             TEXT    NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'WAITING_QUOTE', 'CONFIRMED', 'PROCESSING', 'COMPLETED', 'REJECTED', 'CANCELLED')),
  total_harga        INTEGER CHECK (total_harga IS NULL OR total_harga >= 0),
  tanggal_dibutuhkan TEXT,
  created_at         TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  confirmed_at       TEXT,
  completed_at       TEXT,
  deleted_at         TEXT,
  UNIQUE (list_id, vendor_id)
);

CREATE TABLE IF NOT EXISTS order_items (
  order_item_id        INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id             INTEGER NOT NULL REFERENCES orders (order_id),
  product_id           INTEGER NOT NULL REFERENCES products (product_id),
  qty                  INTEGER NOT NULL CHECK (qty > 0),
  spesifikasi          TEXT,
  nama_produk_snapshot TEXT    NOT NULL,
  satuan_snapshot      TEXT    NOT NULL,
  mekanisme_snapshot   TEXT    NOT NULL CHECK (mekanisme_snapshot IN ('TIERED', 'RFQ')),
  harga_satuan         INTEGER CHECK (harga_satuan IS NULL OR harga_satuan >= 0),
  subtotal             INTEGER CHECK (subtotal IS NULL OR subtotal >= 0)
);

CREATE TABLE IF NOT EXISTS quotations (
  quotation_id   INTEGER PRIMARY KEY AUTOINCREMENT,
  order_item_id  INTEGER NOT NULL REFERENCES order_items (order_item_id),
  harga_satuan   INTEGER NOT NULL CHECK (harga_satuan >= 0),
  catatan        TEXT,
  berlaku_sampai TEXT    NOT NULL,
  status         TEXT    NOT NULL DEFAULT 'OFFERED' CHECK (status IN ('OFFERED', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'SUPERSEDED')),
  created_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_quotations_satu_accepted
  ON quotations (order_item_id)
  WHERE status = 'ACCEPTED';

CREATE TABLE IF NOT EXISTS order_status_histories (
  history_id  INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id    INTEGER NOT NULL REFERENCES orders (order_id),
  changed_by  INTEGER NOT NULL REFERENCES users (user_id),
  status_baru TEXT    NOT NULL CHECK (status_baru IN ('PENDING', 'WAITING_QUOTE', 'CONFIRMED', 'PROCESSING', 'COMPLETED', 'REJECTED', 'CANCELLED')),
  catatan     TEXT,
  changed_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TRIGGER IF NOT EXISTS trg_status_histories_no_update
BEFORE UPDATE ON order_status_histories
BEGIN
  SELECT RAISE(ABORT, 'order_status_histories bersifat append-only: tidak boleh diubah');
END;

CREATE TRIGGER IF NOT EXISTS trg_status_histories_no_delete
BEFORE DELETE ON order_status_histories
BEGIN
  SELECT RAISE(ABORT, 'order_status_histories bersifat append-only: tidak boleh dihapus');
END;

CREATE TABLE IF NOT EXISTS reviews (
  review_id  INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id   INTEGER NOT NULL UNIQUE REFERENCES orders (order_id),
  rating     INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  komentar   TEXT,
  created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
