
-- ============================================================
-- MIGRATION 003
-- PRODUCT MODERATION & AUDIT
-- ============================================================

-- 1. Tambahkan status moderasi
ALTER TABLE products
ADD COLUMN moderation_status TEXT NOT NULL
DEFAULT 'REVIEW_REQUIRED'
CHECK (
  moderation_status IN (
    'UNLOCKED',
    'LOCKED',
    'REVIEW_REQUIRED'
  )
);


-- 2. Validasi seluruh tier harga
WITH ordered_tiers AS (
  SELECT
    pt.product_id,
    pt.tier_id,
    pt.min_qty,
    pt.max_qty,
    pt.harga_satuan,

    ROW_NUMBER() OVER (
      PARTITION BY pt.product_id
      ORDER BY
        pt.min_qty,
        COALESCE(pt.max_qty, 9007199254740992),
        pt.tier_id
    ) AS rn,

    COUNT(*) OVER (
      PARTITION BY pt.product_id
    ) AS tier_count,

    LAG(pt.max_qty) OVER (
      PARTITION BY pt.product_id
      ORDER BY
        pt.min_qty,
        COALESCE(pt.max_qty, 9007199254740992),
        pt.tier_id
    ) AS prev_max_qty

  FROM price_tiers pt
),

tier_validation AS (
  SELECT
    product_id,
    MAX(tier_count) AS tier_count,

    MAX(
      CASE WHEN rn = 1 THEN min_qty END
    ) AS first_min_qty,

    MIN(harga_satuan) AS min_harga_satuan,

    SUM(
      CASE
        WHEN typeof(min_qty) <> 'integer'
          OR min_qty < 1
          OR min_qty > 9007199254740991
        THEN 1

        WHEN max_qty IS NOT NULL
          AND (
            typeof(max_qty) <> 'integer'
            OR max_qty < min_qty
            OR max_qty > 9007199254740991
          )
        THEN 1

        WHEN typeof(harga_satuan) <> 'integer'
          OR harga_satuan < 0
          OR harga_satuan > 9007199254740991
        THEN 1

        WHEN rn < tier_count AND max_qty IS NULL
        THEN 1

        WHEN rn = tier_count AND max_qty IS NOT NULL
        THEN 1

        WHEN rn > 1
          AND (
            prev_max_qty IS NULL
            OR min_qty <> prev_max_qty + 1
          )
        THEN 1

        ELSE 0
      END
    ) AS invalid_tier_rows

  FROM ordered_tiers
  GROUP BY product_id
),

-- 3. Tentukan produk yang layak dipublikasikan
eligible_products AS (
  SELECT p.product_id

  FROM products p

  JOIN vendors v
    ON v.vendor_id = p.vendor_id

  JOIN users u
    ON u.user_id = v.user_id

  JOIN categories c
    ON c.category_id = p.category_id

  LEFT JOIN tier_validation tv
    ON tv.product_id = p.product_id

  WHERE
    p.is_active = 1

    AND u.role = 'VENDOR'
    AND u.status_akun = 'ACTIVE'
    AND v.status_verifikasi = 'VERIFIED'

    AND (
      (
        p.transaction_type = 'RENTAL'
        AND p.rental_price_unit = 'DAY'
      )
      OR
      (
        p.transaction_type IN ('PURCHASE', 'SERVICE')
        AND p.rental_price_unit IS NULL
      )
    )

    AND typeof(p.min_order) = 'integer'
    AND p.min_order BETWEEN 1 AND 9007199254740991

    AND (
      (
        p.transaction_type IN ('PURCHASE', 'RENTAL')
        AND p.jenis = 'GOODS'
        AND typeof(p.stok) = 'integer'
        AND p.stok BETWEEN 0 AND 9007199254740991
      )
      OR
      (
        p.transaction_type = 'SERVICE'
        AND p.jenis = 'SERVICE'
        AND p.stok IS NULL
      )
    )

    AND (
      (
        p.mekanisme = 'TIERED'
        AND tv.product_id IS NOT NULL
        AND tv.tier_count BETWEEN 1 AND 50
        AND tv.invalid_tier_rows = 0
        AND tv.first_min_qty = p.min_order
        AND typeof(p.harga_mulai) = 'integer'
        AND p.harga_mulai BETWEEN 0 AND 9007199254740991
        AND p.harga_mulai = tv.min_harga_satuan
      )

      OR

      (
        p.mekanisme = 'RFQ'
        AND (
          p.harga_mulai IS NULL
          OR (
            typeof(p.harga_mulai) = 'integer'
            AND p.harga_mulai BETWEEN 0 AND 9007199254740991
          )
        )
      )
    )
)

-- 4. Produk legacy eligible tetap aktif; produk lain dikarantina untuk review.
UPDATE products
SET
  is_active = CASE
    WHEN product_id IN (SELECT product_id FROM eligible_products) THEN is_active
    ELSE 0
  END,
  moderation_status = CASE
    WHEN product_id IN (SELECT product_id FROM eligible_products) THEN 'UNLOCKED'
    ELSE 'REVIEW_REQUIRED'
  END;


-- 6. Insert guard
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

-- 7. Update guard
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

-- 8. Tambahkan target produk ke audit log
ALTER TABLE activity_logs
ADD COLUMN target_product_id INTEGER
REFERENCES products(product_id)
ON DELETE RESTRICT;


-- 9. Index audit log
CREATE INDEX IF NOT EXISTS idx_activity_logs_target_product_id
ON activity_logs(target_product_id)
WHERE target_product_id IS NOT NULL;


-- ============================================================
-- END MIGRATION 003
-- ============================================================