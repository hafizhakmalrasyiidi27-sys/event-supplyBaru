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
  verified_at       TEXT,
  review_revision    INTEGER NOT NULL DEFAULT 1 CHECK (
    typeof(review_revision) = 'integer' AND review_revision BETWEEN 1 AND 9007199254740991
  )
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
  moderation_status TEXT NOT NULL DEFAULT 'REVIEW_REQUIRED' CHECK (
    moderation_status IN ('UNLOCKED', 'LOCKED', 'REVIEW_REQUIRED')
  ),
  updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
   transaction_type TEXT CHECK (
    transaction_type IS NULL OR
    (transaction_type IN ('PURCHASE', 'RENTAL') AND jenis = 'GOODS') OR
    (transaction_type = 'SERVICE' AND jenis = 'SERVICE')
  ),
  rental_price_unit TEXT CHECK (COALESCE(
    (rental_price_unit IS NULL AND COALESCE(transaction_type, '') <> 'RENTAL') OR
    (rental_price_unit = 'DAY' AND transaction_type = 'RENTAL'), 0)
  ),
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
  target_product_id INTEGER REFERENCES products (product_id) ON DELETE RESTRICT,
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
  estimasi_harga_satuan INTEGER CHECK (estimasi_harga_satuan IS NULL OR estimasi_harga_satuan >= 0),
  rental_start_date TEXT CHECK (rental_start_date IS NULL OR COALESCE(date(rental_start_date) = rental_start_date, 0)),
  rental_end_date TEXT CHECK (
    (rental_start_date IS NULL) = (rental_end_date IS NULL) AND
    (rental_end_date IS NULL OR
      (COALESCE(date(rental_end_date) = rental_end_date, 0) AND rental_end_date > rental_start_date))
  ),
  service_scheduled_at TEXT CHECK (
    service_scheduled_at IS NULL OR
    COALESCE(instr(service_scheduled_at, char(0)) = 0 AND strftime('%Y-%m-%dT%H:%M:%S', substr(service_scheduled_at, 1, 19)) = substr(service_scheduled_at, 1, 19) AND substr(service_scheduled_at, 12, 2) <= '23' AND ((length(service_scheduled_at) = 20 AND substr(service_scheduled_at, 20, 1) = 'Z') OR (length(service_scheduled_at) = 24 AND substr(service_scheduled_at, 20, 1) = '.' AND substr(service_scheduled_at, 21, 3) GLOB '[0-9][0-9][0-9]' AND substr(service_scheduled_at, 24, 1) = 'Z')), 0)
  )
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
  subtotal             INTEGER CHECK (subtotal IS NULL OR subtotal >= 0),
  rental_start_date TEXT CHECK (rental_start_date IS NULL OR COALESCE(date(rental_start_date) = rental_start_date, 0)),
  rental_end_date TEXT CHECK (
    (rental_start_date IS NULL) = (rental_end_date IS NULL) AND
    (rental_end_date IS NULL OR
      (COALESCE(date(rental_end_date) = rental_end_date, 0) AND rental_end_date > rental_start_date))
  ),
  rental_days INTEGER CHECK (
    rental_days IS NULL OR
    (rental_days >= 1 AND rental_days = CAST(julianday(rental_end_date) - julianday(rental_start_date) AS INTEGER))
  ),
  service_scheduled_at TEXT CHECK (
    service_scheduled_at IS NULL OR
    COALESCE(instr(service_scheduled_at, char(0)) = 0 AND strftime('%Y-%m-%dT%H:%M:%S', substr(service_scheduled_at, 1, 19)) = substr(service_scheduled_at, 1, 19) AND substr(service_scheduled_at, 12, 2) <= '23' AND ((length(service_scheduled_at) = 20 AND substr(service_scheduled_at, 20, 1) = 'Z') OR (length(service_scheduled_at) = 24 AND substr(service_scheduled_at, 20, 1) = '.' AND substr(service_scheduled_at, 21, 3) GLOB '[0-9][0-9][0-9]' AND substr(service_scheduled_at, 24, 1) = 'Z')), 0)
  ),
  stock_state TEXT CHECK (stock_state IS NULL OR stock_state IN ('NOT_APPLIED', 'DEDUCTED', 'RESTORED')),
  rental_price_unit_snapshot TEXT CHECK (rental_price_unit_snapshot IS NULL OR rental_price_unit_snapshot = 'DAY'),
  transaction_type_snapshot TEXT CHECK (
    (transaction_type_snapshot IS NULL
      AND rental_start_date IS NULL AND rental_end_date IS NULL AND rental_days IS NULL
      AND service_scheduled_at IS NULL AND stock_state IS NULL
      AND rental_price_unit_snapshot IS NULL) OR
    (transaction_type_snapshot = 'PURCHASE'
      AND rental_start_date IS NULL AND rental_end_date IS NULL AND rental_days IS NULL
      AND service_scheduled_at IS NULL AND stock_state IS NOT NULL
      AND rental_price_unit_snapshot IS NULL) OR
    (transaction_type_snapshot = 'RENTAL'
      AND rental_start_date IS NOT NULL AND rental_end_date IS NOT NULL AND rental_days IS NOT NULL
      AND service_scheduled_at IS NULL AND stock_state IS NULL
      AND rental_price_unit_snapshot IS NOT NULL AND rental_price_unit_snapshot = 'DAY') OR
    (transaction_type_snapshot = 'SERVICE'
      AND rental_start_date IS NULL AND rental_end_date IS NULL AND rental_days IS NULL
      AND stock_state IS NULL AND rental_price_unit_snapshot IS NULL)
  )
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

CREATE TRIGGER IF NOT EXISTS trg_products_tipe_wajib
BEFORE INSERT ON products
WHEN NEW.transaction_type IS NULL
BEGIN
  SELECT RAISE(ABORT, 'products.transaction_type wajib diisi untuk produk baru');
END;

CREATE TRIGGER IF NOT EXISTS trg_products_tipe_tetap
BEFORE UPDATE OF transaction_type ON products
WHEN OLD.transaction_type IS NOT NULL AND NEW.transaction_type IS NOT OLD.transaction_type
BEGIN
  SELECT RAISE(ABORT, 'products.transaction_type tidak boleh diubah setelah ditentukan');
END;

CREATE TRIGGER IF NOT EXISTS trg_products_moderation_insert_guard
BEFORE INSERT ON products
FOR EACH ROW
WHEN NEW.is_active = 1 AND (
  NEW.moderation_status <> 'UNLOCKED'
  OR NEW.transaction_type IS NULL
  OR typeof(NEW.min_order) <> 'integer' OR NEW.min_order < 1 OR NEW.min_order > 9007199254740991
  OR NOT EXISTS (
    SELECT 1 FROM vendors v JOIN users u ON u.user_id = v.user_id
    WHERE v.vendor_id = NEW.vendor_id AND v.status_verifikasi = 'VERIFIED'
      AND u.role = 'VENDOR' AND u.status_akun = 'ACTIVE'
  )
  OR NOT (
    (NEW.transaction_type IN ('PURCHASE', 'RENTAL') AND NEW.jenis = 'GOODS'
      AND typeof(NEW.stok) = 'integer' AND NEW.stok BETWEEN 0 AND 9007199254740991
      AND ((NEW.transaction_type = 'RENTAL' AND NEW.rental_price_unit = 'DAY')
        OR (NEW.transaction_type = 'PURCHASE' AND NEW.rental_price_unit IS NULL)))
    OR (NEW.transaction_type = 'SERVICE' AND NEW.jenis = 'SERVICE' AND NEW.stok IS NULL
      AND NEW.rental_price_unit IS NULL)
  )
  OR (
    NEW.mekanisme = 'TIERED'
    AND (
      (SELECT COUNT(*) FROM price_tiers t WHERE t.product_id = NEW.product_id) NOT BETWEEN 1 AND 50
      OR typeof(NEW.harga_mulai) <> 'integer'
      OR NEW.harga_mulai < 0 OR NEW.harga_mulai > 9007199254740991
      OR NEW.harga_mulai IS NOT (
        SELECT MIN(t.harga_satuan) FROM price_tiers t WHERE t.product_id = NEW.product_id
      )
      OR EXISTS (
        SELECT 1 FROM price_tiers t
        WHERE t.product_id = NEW.product_id
          AND (
            typeof(t.min_qty) <> 'integer' OR t.min_qty < 1 OR t.min_qty > 9007199254740991
            OR t.min_qty < NEW.min_order
            OR (t.max_qty IS NOT NULL AND (
              typeof(t.max_qty) <> 'integer' OR t.max_qty < t.min_qty OR t.max_qty > 9007199254740991
            ))
            OR typeof(t.harga_satuan) <> 'integer'
            OR t.harga_satuan < 0 OR t.harga_satuan > 9007199254740991
          )
      )
      OR (SELECT MIN(t.min_qty) FROM price_tiers t WHERE t.product_id = NEW.product_id) <> NEW.min_order
      OR (SELECT COUNT(*) FROM price_tiers t WHERE t.product_id = NEW.product_id AND t.max_qty IS NULL) <> 1
      OR NOT EXISTS (
        SELECT 1 FROM price_tiers t
        WHERE t.product_id = NEW.product_id AND t.max_qty IS NULL
          AND t.min_qty = (
            SELECT MAX(last_tier.min_qty) FROM price_tiers last_tier
            WHERE last_tier.product_id = NEW.product_id
          )
      )
      OR EXISTS (
        SELECT 1 FROM price_tiers t
        WHERE t.product_id = NEW.product_id AND t.min_qty > NEW.min_order
          AND (
            (SELECT prev.max_qty FROM price_tiers prev
             WHERE prev.product_id = t.product_id AND prev.min_qty < t.min_qty
             ORDER BY prev.min_qty DESC LIMIT 1) IS NULL
            OR t.min_qty <> (
              SELECT prev.max_qty + 1 FROM price_tiers prev
              WHERE prev.product_id = t.product_id AND prev.min_qty < t.min_qty
              ORDER BY prev.min_qty DESC LIMIT 1
            )
          )
      )
    )
  )
  OR (
    NEW.mekanisme = 'RFQ'
    AND NEW.harga_mulai IS NOT NULL
    AND (
      typeof(NEW.harga_mulai) <> 'integer'
      OR NEW.harga_mulai < 0 OR NEW.harga_mulai > 9007199254740991
    )
  )
)
BEGIN
  SELECT RAISE(ABORT, 'produk tidak memenuhi syarat publikasi');
END;

CREATE TRIGGER IF NOT EXISTS trg_products_moderation_update_guard
BEFORE UPDATE OF is_active, moderation_status, mekanisme, transaction_type, rental_price_unit,
  min_order, harga_mulai, stok, vendor_id, category_id, jenis ON products
FOR EACH ROW
WHEN NEW.is_active = 1 AND (
  NEW.moderation_status <> 'UNLOCKED'
  OR NEW.transaction_type IS NULL
  OR typeof(NEW.min_order) <> 'integer' OR NEW.min_order < 1 OR NEW.min_order > 9007199254740991
  OR NOT EXISTS (
    SELECT 1 FROM vendors v JOIN users u ON u.user_id = v.user_id
    WHERE v.vendor_id = NEW.vendor_id AND v.status_verifikasi = 'VERIFIED'
      AND u.role = 'VENDOR' AND u.status_akun = 'ACTIVE'
  )
  OR NOT (
    (NEW.transaction_type IN ('PURCHASE', 'RENTAL') AND NEW.jenis = 'GOODS'
      AND typeof(NEW.stok) = 'integer' AND NEW.stok BETWEEN 0 AND 9007199254740991
      AND ((NEW.transaction_type = 'RENTAL' AND NEW.rental_price_unit = 'DAY')
        OR (NEW.transaction_type = 'PURCHASE' AND NEW.rental_price_unit IS NULL)))
    OR (NEW.transaction_type = 'SERVICE' AND NEW.jenis = 'SERVICE' AND NEW.stok IS NULL
      AND NEW.rental_price_unit IS NULL)
  )
  OR (
    NEW.mekanisme = 'TIERED'
    AND (
      (SELECT COUNT(*) FROM price_tiers t WHERE t.product_id = NEW.product_id) NOT BETWEEN 1 AND 50
      OR typeof(NEW.harga_mulai) <> 'integer'
      OR NEW.harga_mulai < 0 OR NEW.harga_mulai > 9007199254740991
      OR NEW.harga_mulai IS NOT (
        SELECT MIN(t.harga_satuan) FROM price_tiers t WHERE t.product_id = NEW.product_id
      )
      OR EXISTS (
        SELECT 1 FROM price_tiers t
        WHERE t.product_id = NEW.product_id
          AND (
            typeof(t.min_qty) <> 'integer' OR t.min_qty < 1 OR t.min_qty > 9007199254740991
            OR t.min_qty < NEW.min_order
            OR (t.max_qty IS NOT NULL AND (
              typeof(t.max_qty) <> 'integer' OR t.max_qty < t.min_qty OR t.max_qty > 9007199254740991
            ))
            OR typeof(t.harga_satuan) <> 'integer'
            OR t.harga_satuan < 0 OR t.harga_satuan > 9007199254740991
          )
      )
      OR (SELECT MIN(t.min_qty) FROM price_tiers t WHERE t.product_id = NEW.product_id) <> NEW.min_order
      OR (SELECT COUNT(*) FROM price_tiers t WHERE t.product_id = NEW.product_id AND t.max_qty IS NULL) <> 1
      OR NOT EXISTS (
        SELECT 1 FROM price_tiers t
        WHERE t.product_id = NEW.product_id AND t.max_qty IS NULL
          AND t.min_qty = (
            SELECT MAX(last_tier.min_qty) FROM price_tiers last_tier
            WHERE last_tier.product_id = NEW.product_id
          )
      )
      OR EXISTS (
        SELECT 1 FROM price_tiers t
        WHERE t.product_id = NEW.product_id AND t.min_qty > NEW.min_order
          AND (
            (SELECT prev.max_qty FROM price_tiers prev
             WHERE prev.product_id = t.product_id AND prev.min_qty < t.min_qty
             ORDER BY prev.min_qty DESC LIMIT 1) IS NULL
            OR t.min_qty <> (
              SELECT prev.max_qty + 1 FROM price_tiers prev
              WHERE prev.product_id = t.product_id AND prev.min_qty < t.min_qty
              ORDER BY prev.min_qty DESC LIMIT 1
            )
          )
      )
    )
  )
  OR (
    NEW.mekanisme = 'RFQ'
    AND NEW.harga_mulai IS NOT NULL
    AND (
      typeof(NEW.harga_mulai) <> 'integer'
      OR NEW.harga_mulai < 0 OR NEW.harga_mulai > 9007199254740991
    )
  )
)
BEGIN
  SELECT RAISE(ABORT, 'produk tidak memenuhi syarat publikasi');
END;

CREATE TRIGGER IF NOT EXISTS trg_products_tier_moq_guard
BEFORE UPDATE OF min_order, mekanisme ON products
WHEN NEW.mekanisme = 'TIERED'
 AND EXISTS (
   SELECT 1 FROM price_tiers t
   WHERE t.product_id = NEW.product_id AND t.min_qty < NEW.min_order
 )
BEGIN
  SELECT RAISE(ABORT, 'tier TIERED tidak boleh dimulai di bawah MOQ');
END;

CREATE TRIGGER IF NOT EXISTS trg_price_tiers_insert_guard
BEFORE INSERT ON price_tiers
WHEN EXISTS (
  SELECT 1 FROM products p
  WHERE p.product_id = NEW.product_id AND p.mekanisme = 'TIERED'
    AND (
      typeof(NEW.min_qty) <> 'integer' OR NEW.min_qty < 1 OR NEW.min_qty > 9007199254740991
      OR NEW.min_qty < p.min_order
      OR (NEW.max_qty IS NOT NULL AND (
        typeof(NEW.max_qty) <> 'integer' OR NEW.max_qty < NEW.min_qty OR NEW.max_qty > 9007199254740991
      ))
      OR typeof(NEW.harga_satuan) <> 'integer' OR NEW.harga_satuan < 0 OR NEW.harga_satuan > 9007199254740991
      OR EXISTS (
        SELECT 1 FROM price_tiers t
        WHERE t.product_id = NEW.product_id
          AND NEW.min_qty <= COALESCE(t.max_qty, 9007199254740991)
          AND (NEW.max_qty IS NULL OR t.min_qty <= NEW.max_qty)
      )
    )
)
BEGIN
  SELECT RAISE(ABORT, 'tier TIERED tidak valid atau tumpang tindih');
END;

CREATE TRIGGER IF NOT EXISTS trg_price_tiers_update_guard
BEFORE UPDATE OF product_id, min_qty, max_qty, harga_satuan ON price_tiers
WHEN EXISTS (
  SELECT 1 FROM products p
  WHERE p.product_id = NEW.product_id AND p.mekanisme = 'TIERED'
    AND (
      typeof(NEW.min_qty) <> 'integer' OR NEW.min_qty < 1 OR NEW.min_qty > 9007199254740991
      OR NEW.min_qty < p.min_order
      OR (NEW.max_qty IS NOT NULL AND (
        typeof(NEW.max_qty) <> 'integer' OR NEW.max_qty < NEW.min_qty OR NEW.max_qty > 9007199254740991
      ))
      OR typeof(NEW.harga_satuan) <> 'integer' OR NEW.harga_satuan < 0 OR NEW.harga_satuan > 9007199254740991
      OR EXISTS (
        SELECT 1 FROM price_tiers t
        WHERE t.product_id = NEW.product_id AND t.tier_id <> OLD.tier_id
          AND NEW.min_qty <= COALESCE(t.max_qty, 9007199254740991)
          AND (NEW.max_qty IS NULL OR t.min_qty <= NEW.max_qty)
      )
    )
)
BEGIN
  SELECT RAISE(ABORT, 'tier TIERED tidak valid atau tumpang tindih');
END;

CREATE TRIGGER IF NOT EXISTS trg_price_tiers_published_insert_guard
BEFORE INSERT ON price_tiers
WHEN EXISTS (
  SELECT 1 FROM products p
  WHERE p.product_id = NEW.product_id AND p.is_active = 1 AND p.mekanisme = 'TIERED'
)
BEGIN
  SELECT RAISE(ABORT, 'produk publik harus dinonaktifkan sebelum tier diubah');
END;

CREATE TRIGGER IF NOT EXISTS trg_price_tiers_published_update_guard
BEFORE UPDATE ON price_tiers
WHEN EXISTS (
  SELECT 1 FROM products p
  WHERE p.product_id IN (OLD.product_id, NEW.product_id) AND p.is_active = 1 AND p.mekanisme = 'TIERED'
)
BEGIN
  SELECT RAISE(ABORT, 'produk publik harus dinonaktifkan sebelum tier diubah');
END;

CREATE TRIGGER IF NOT EXISTS trg_price_tiers_published_delete_guard
BEFORE DELETE ON price_tiers
WHEN EXISTS (
  SELECT 1 FROM products p
  WHERE p.product_id = OLD.product_id AND p.is_active = 1 AND p.mekanisme = 'TIERED'
)
BEGIN
  SELECT RAISE(ABORT, 'produk publik harus dinonaktifkan sebelum tier diubah');
END;

CREATE TRIGGER IF NOT EXISTS trg_procurement_items_jadwal_insert
BEFORE INSERT ON procurement_items
WHEN (NEW.rental_start_date IS NOT NULL AND
        COALESCE((SELECT transaction_type FROM products WHERE product_id = NEW.product_id), '') <> 'RENTAL')
  OR (NEW.service_scheduled_at IS NOT NULL AND
        COALESCE((SELECT transaction_type FROM products WHERE product_id = NEW.product_id), '') <> 'SERVICE')
BEGIN
  SELECT RAISE(ABORT, 'jadwal item tidak sesuai dengan transaction_type produk');
END;

CREATE TRIGGER IF NOT EXISTS trg_procurement_items_jadwal_update
BEFORE UPDATE ON procurement_items
WHEN (NEW.rental_start_date IS NOT NULL AND
        COALESCE((SELECT transaction_type FROM products WHERE product_id = NEW.product_id), '') <> 'RENTAL')
  OR (NEW.service_scheduled_at IS NOT NULL AND
        COALESCE((SELECT transaction_type FROM products WHERE product_id = NEW.product_id), '') <> 'SERVICE')
BEGIN
  SELECT RAISE(ABORT, 'jadwal item tidak sesuai dengan transaction_type produk');
END;

CREATE TRIGGER IF NOT EXISTS trg_order_items_snapshot_wajib
BEFORE INSERT ON order_items
WHEN NEW.transaction_type_snapshot IS NULL
BEGIN
  SELECT RAISE(ABORT, 'order_items.transaction_type_snapshot wajib diisi untuk item baru');
END;

CREATE TRIGGER IF NOT EXISTS trg_order_items_snapshot_sesuai_produk_insert
BEFORE INSERT ON order_items
WHEN NEW.transaction_type_snapshot IS NOT NULL AND (
     NEW.transaction_type_snapshot IS NOT (SELECT transaction_type FROM products WHERE product_id = NEW.product_id)
  OR NEW.rental_price_unit_snapshot IS NOT (SELECT rental_price_unit FROM products WHERE product_id = NEW.product_id))
BEGIN
  SELECT RAISE(ABORT, 'snapshot tipe transaksi tidak sesuai dengan produk');
END;

CREATE TRIGGER IF NOT EXISTS trg_order_items_snapshot_sesuai_produk_update
BEFORE UPDATE OF transaction_type_snapshot, rental_price_unit_snapshot, product_id ON order_items
WHEN NEW.transaction_type_snapshot IS NOT NULL AND (
     NEW.transaction_type_snapshot IS NOT (SELECT transaction_type FROM products WHERE product_id = NEW.product_id)
  OR NEW.rental_price_unit_snapshot IS NOT (SELECT rental_price_unit FROM products WHERE product_id = NEW.product_id))
BEGIN
  SELECT RAISE(ABORT, 'snapshot tipe transaksi tidak sesuai dengan produk');
END;

CREATE TRIGGER IF NOT EXISTS trg_order_items_snapshot_tetap
BEFORE UPDATE OF transaction_type_snapshot, rental_price_unit_snapshot ON order_items
WHEN OLD.transaction_type_snapshot IS NOT NULL AND (
     NEW.transaction_type_snapshot IS NOT OLD.transaction_type_snapshot
  OR NEW.rental_price_unit_snapshot IS NOT OLD.rental_price_unit_snapshot)
BEGIN
  SELECT RAISE(ABORT, 'snapshot tipe transaksi tidak boleh diubah atau dikosongkan');
END;

CREATE INDEX IF NOT EXISTS idx_activity_logs_target_product_id
  ON activity_logs (target_product_id)
  WHERE target_product_id IS NOT NULL;

-- AV39: revision dimulai dari 1; ID vendor yang sudah terpakai tidak dapat dipakai ulang.
-- BEFORE mencegah REPLACE pada ID yang sama, termasuk dalam INSERT multi-baris.
CREATE TRIGGER IF NOT EXISTS trg_vendors_review_insert_guard
BEFORE INSERT ON vendors
WHEN NEW.review_revision IS NOT 1
  OR EXISTS (SELECT 1 FROM vendors WHERE vendor_id = NEW.vendor_id)
BEGIN
  SELECT RAISE(ABORT, 'AV39: vendor baru harus memakai ID baru dan revisi 1');
END;

-- Setelah alokasi ROWID, seq masih menyimpan high-water mark sebelum statement.
CREATE TRIGGER IF NOT EXISTS trg_vendors_review_id_reuse
AFTER INSERT ON vendors
WHEN NEW.vendor_id <= COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'vendors'), 0)
BEGIN
  SELECT RAISE(ABORT, 'AV39: ID vendor tidak boleh digunakan ulang');
END;

-- Trigger internal menulis tepat +1. Jalur SQL yang sama hanya dapat maju satu
-- langkah; reset, lompatan, overflow, dan perubahan identitas ditolak.
CREATE TRIGGER IF NOT EXISTS trg_vendors_review_update_guard
BEFORE UPDATE ON vendors
WHEN NEW.vendor_id IS NOT OLD.vendor_id
  OR (
    NEW.review_revision IS NOT OLD.review_revision AND (
      typeof(NEW.review_revision) <> 'integer'
      OR NEW.review_revision > 9007199254740991
      OR NEW.review_revision IS NOT OLD.review_revision + 1
    )
  )
BEGIN
  SELECT RAISE(ABORT, 'AV39: identitas atau kenaikan revisi vendor tidak sah');
END;

CREATE TRIGGER IF NOT EXISTS trg_vendors_review_revision
AFTER UPDATE OF user_id, nama_vendor, alamat, deskripsi, bukti_supplier,
  status_verifikasi, verified_by, verified_at ON vendors
WHEN NEW.review_revision IS OLD.review_revision AND (
  NEW.user_id IS NOT OLD.user_id
  OR NEW.nama_vendor COLLATE BINARY IS NOT OLD.nama_vendor
  OR NEW.alamat COLLATE BINARY IS NOT OLD.alamat
  OR NEW.deskripsi COLLATE BINARY IS NOT OLD.deskripsi
  OR NEW.bukti_supplier COLLATE BINARY IS NOT OLD.bukti_supplier
  OR NEW.status_verifikasi COLLATE BINARY IS NOT OLD.status_verifikasi
  OR NEW.verified_by IS NOT OLD.verified_by
  OR NEW.verified_at COLLATE BINARY IS NOT OLD.verified_at
)
BEGIN
  UPDATE vendors SET review_revision = review_revision + 1 WHERE vendor_id = NEW.vendor_id;
END;

CREATE TRIGGER IF NOT EXISTS trg_users_vendor_review_revision
AFTER UPDATE OF role, status_akun, nama, email, no_hp ON users
WHEN NEW.role COLLATE BINARY IS NOT OLD.role
  OR NEW.status_akun COLLATE BINARY IS NOT OLD.status_akun
  OR NEW.nama COLLATE BINARY IS NOT OLD.nama
  OR NEW.email COLLATE BINARY IS NOT OLD.email
  OR NEW.no_hp COLLATE BINARY IS NOT OLD.no_hp
BEGIN
  UPDATE vendors SET review_revision = review_revision + 1 WHERE user_id = NEW.user_id;
END;

-- REPLACE pada primary key pemilik bisa melewati trigger UPDATE. Gunakan UPDATE.
CREATE TRIGGER IF NOT EXISTS trg_users_vendor_review_insert_guard
BEFORE INSERT ON users
WHEN EXISTS (SELECT 1 FROM vendors WHERE user_id = NEW.user_id)
BEGIN
  SELECT RAISE(ABORT, 'AV39: record pemilik vendor harus diubah melalui UPDATE');
END;

-- Cakup juga assignment pada alias rowid dan UPDATE OR REPLACE.
CREATE TRIGGER IF NOT EXISTS trg_users_vendor_review_identity_guard
BEFORE UPDATE ON users
WHEN NEW.user_id IS NOT OLD.user_id
  AND EXISTS (SELECT 1 FROM vendors WHERE user_id IN (OLD.user_id, NEW.user_id))
BEGIN
  SELECT RAISE(ABORT, 'AV39: ID akun yang terhubung ke vendor tidak boleh diubah');
END;
