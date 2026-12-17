const MAX_SAFE = 9007199254740991;
const integer = (column, lower = 0) => `(typeof(${column}) = 'integer' AND ${column} BETWEEN ${lower} AND ${MAX_SAFE})`;
const optionalAmount = column => `(${column} IS NULL OR ${integer(column)})`;
export const publicEligibilitySql = `
  WITH candidates AS (
    SELECT p.product_id, p.vendor_id, p.min_order, p.mekanisme, p.harga_mulai
    FROM products p JOIN categories c ON c.category_id = p.category_id
    JOIN vendors v ON v.vendor_id = p.vendor_id JOIN users u ON u.user_id = v.user_id
    WHERE length(trim(p.satuan)) BETWEEN 1 AND 40 AND instr(p.satuan, char(0)) = 0
      AND p.satuan NOT GLOB ('*[' || char(1) || '-' || char(31) || char(127) || ']*')
      AND ${integer('c.category_id', 1)}
      AND p.is_active = 1 AND p.moderation_status = 'UNLOCKED'
      AND u.role = 'VENDOR' AND u.status_akun = 'ACTIVE' AND v.status_verifikasi = 'VERIFIED'
      AND p.transaction_type IN ('PURCHASE', 'RENTAL', 'SERVICE')
      AND ${integer('p.min_order', 1)} AND ${optionalAmount('p.harga_mulai')}
      AND ((p.transaction_type = 'RENTAL' AND p.rental_price_unit = 'DAY')
        OR (p.transaction_type <> 'RENTAL' AND p.rental_price_unit IS NULL))
      AND ((p.transaction_type = 'SERVICE' AND p.stok IS NULL)
        OR (p.transaction_type <> 'SERVICE' AND ${integer('p.stok')}))
  ), ranked AS (
    SELECT t.product_id, t.min_qty, t.max_qty, t.harga_satuan, c.min_order,
      ROW_NUMBER() OVER w AS position, LAG(t.max_qty) OVER w AS previous_max,
      COUNT(*) OVER (PARTITION BY t.product_id) AS tier_count
    FROM price_tiers t JOIN candidates c ON c.product_id = t.product_id
    WHERE c.mekanisme = 'TIERED'
    WINDOW w AS (PARTITION BY t.product_id ORDER BY t.min_qty, t.tier_id)
  ), complete AS (
    SELECT product_id, MIN(harga_satuan) AS minimum_price
    FROM ranked GROUP BY product_id
    HAVING COUNT(*) <= 50 AND MIN(CASE WHEN
      ${integer('min_qty', 1)} AND ${integer('harga_satuan')}
      AND ((max_qty IS NULL AND position = tier_count)
        OR (${integer('max_qty', 1)} AND max_qty >= min_qty AND position < tier_count))
      AND ((position = 1 AND min_qty = min_order) OR (position > 1 AND min_qty - previous_max = 1))
      THEN 1 ELSE 0 END) = 1
  )
  SELECT c.product_id, c.vendor_id FROM candidates c LEFT JOIN complete t ON t.product_id = c.product_id
  WHERE c.mekanisme = 'RFQ' OR (c.mekanisme = 'TIERED' AND c.harga_mulai = t.minimum_price)`;
