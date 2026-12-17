-- Migrasi 1: tipe transaksi PURCHASE / RENTAL / SERVICE.
-- Semua kolom baru nullable agar data lama tidak ditebak. Record baru dipaksa
-- lewat trigger. Runner menaikkan PRAGMA user_version setelah file ini sukses.
-- Urutan kolom penting: CHECK hanya boleh merujuk kolom yang sudah ada.

ALTER TABLE products ADD COLUMN transaction_type TEXT CHECK (
    transaction_type IS NULL OR
    (transaction_type IN ('PURCHASE', 'RENTAL') AND jenis = 'GOODS') OR
    (transaction_type = 'SERVICE' AND jenis = 'SERVICE')
  );

ALTER TABLE products ADD COLUMN rental_price_unit TEXT CHECK (COALESCE(
    (rental_price_unit IS NULL AND COALESCE(transaction_type, '') <> 'RENTAL') OR
    (rental_price_unit = 'DAY' AND transaction_type = 'RENTAL'), 0)
  );

ALTER TABLE procurement_items ADD COLUMN rental_start_date TEXT CHECK (rental_start_date IS NULL OR COALESCE(date(rental_start_date) = rental_start_date, 0));

ALTER TABLE procurement_items ADD COLUMN rental_end_date TEXT CHECK (
    (rental_start_date IS NULL) = (rental_end_date IS NULL) AND
    (rental_end_date IS NULL OR
      (COALESCE(date(rental_end_date) = rental_end_date, 0) AND rental_end_date > rental_start_date))
  );

ALTER TABLE procurement_items ADD COLUMN service_scheduled_at TEXT CHECK (
    service_scheduled_at IS NULL OR
    COALESCE(instr(service_scheduled_at, char(0)) = 0 AND strftime('%Y-%m-%dT%H:%M:%S', substr(service_scheduled_at, 1, 19)) = substr(service_scheduled_at, 1, 19) AND substr(service_scheduled_at, 12, 2) <= '23' AND ((length(service_scheduled_at) = 20 AND substr(service_scheduled_at, 20, 1) = 'Z') OR (length(service_scheduled_at) = 24 AND substr(service_scheduled_at, 20, 1) = '.' AND substr(service_scheduled_at, 21, 3) GLOB '[0-9][0-9][0-9]' AND substr(service_scheduled_at, 24, 1) = 'Z')), 0)
  );

ALTER TABLE order_items ADD COLUMN rental_start_date TEXT CHECK (rental_start_date IS NULL OR COALESCE(date(rental_start_date) = rental_start_date, 0));

ALTER TABLE order_items ADD COLUMN rental_end_date TEXT CHECK (
    (rental_start_date IS NULL) = (rental_end_date IS NULL) AND
    (rental_end_date IS NULL OR
      (COALESCE(date(rental_end_date) = rental_end_date, 0) AND rental_end_date > rental_start_date))
  );

ALTER TABLE order_items ADD COLUMN rental_days INTEGER CHECK (
    rental_days IS NULL OR
    (rental_days >= 1 AND rental_days = CAST(julianday(rental_end_date) - julianday(rental_start_date) AS INTEGER))
  );

ALTER TABLE order_items ADD COLUMN service_scheduled_at TEXT CHECK (
    service_scheduled_at IS NULL OR
    COALESCE(instr(service_scheduled_at, char(0)) = 0 AND strftime('%Y-%m-%dT%H:%M:%S', substr(service_scheduled_at, 1, 19)) = substr(service_scheduled_at, 1, 19) AND substr(service_scheduled_at, 12, 2) <= '23' AND ((length(service_scheduled_at) = 20 AND substr(service_scheduled_at, 20, 1) = 'Z') OR (length(service_scheduled_at) = 24 AND substr(service_scheduled_at, 20, 1) = '.' AND substr(service_scheduled_at, 21, 3) GLOB '[0-9][0-9][0-9]' AND substr(service_scheduled_at, 24, 1) = 'Z')), 0)
  );

ALTER TABLE order_items ADD COLUMN stock_state TEXT CHECK (stock_state IS NULL OR stock_state IN ('NOT_APPLIED', 'DEDUCTED', 'RESTORED'));

ALTER TABLE order_items ADD COLUMN rental_price_unit_snapshot TEXT CHECK (rental_price_unit_snapshot IS NULL OR rental_price_unit_snapshot = 'DAY');

ALTER TABLE order_items ADD COLUMN transaction_type_snapshot TEXT CHECK (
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
