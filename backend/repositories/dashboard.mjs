import { publicEligibilitySql } from './public-product-eligibility.mjs';
const MAX_SAFE = 9007199254740991;
const integer = (column, lower = 0) => `(typeof(${column}) = 'integer' AND ${column} BETWEEN ${lower} AND ${MAX_SAFE})`;
const utc = column => `CASE
  WHEN ${column} = strftime('%Y-%m-%dT%H:%M:%SZ', ${column}) THEN substr(${column}, 1, 19) || '.000Z'
  WHEN ${column} = strftime('%Y-%m-%dT%H:%M:%fZ', ${column}) THEN ${column}
  END`;
const inPeriod = column => `($start IS NULL OR (${column} >= $start AND ${column} < $end))`;
const orderScope = 'o.deleted_at IS NULL AND ($vendor IS NULL OR o.vendor_id = $vendor)';

const intake = `WITH intake AS (
  SELECT o.order_id AS id, o.status, ${utc('o.created_at')} AS createdAt
  FROM orders o WHERE ${orderScope}
)`;
const completion = `
  WITH scoped AS (
    SELECT o.order_id, o.total_harga FROM orders o WHERE ${orderScope} AND o.status = 'COMPLETED'
  ), events AS (
    SELECT h.order_id, MIN(${utc('h.changed_at')}) AS completedAt,
      COUNT(*) - COUNT(${utc('h.changed_at')}) AS invalidEvents
    FROM order_status_histories h JOIN scoped s ON s.order_id = h.order_id
    WHERE h.status_baru = 'COMPLETED' GROUP BY h.order_id
  )
  SELECT (e.completedAt IS NULL OR e.invalidEvents > 0 OR
      (${inPeriod('e.completedAt')} AND NOT ${integer('s.total_harga')})) AS incomplete,
    (e.completedAt IS NOT NULL AND ${inPeriod('e.completedAt')}) AS count,
    CASE WHEN e.completedAt IS NOT NULL AND ${inPeriod('e.completedAt')}
      AND ${integer('s.total_harga')} THEN s.total_harga ELSE 0 END AS total
  FROM scoped s LEFT JOIN events e ON e.order_id = s.order_id`;

export function createDashboardRepository(db, {
  moderationApproved = false, marketplaceVisibilityApproved = false,
  ordersApproved = false, completionHistoryApproved = false, rfqWorkflowApproved = false,
} = {}) {
  function hasColumns(table, names) {
    const columns = new Set(db.prepare('SELECT name FROM pragma_table_info(?)').all(table).map(row => row.name));
    return names.every(name => columns.has(name));
  }
  function exact(sql) {
    const statement = db.prepare(sql);
    statement.setReadBigInts(true);
    return statement;
  }

  const hasModeration = moderationApproved === true && hasColumns('products', ['moderation_status']);
  const productCounts = exact(`SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE is_active = 1) AS published
    FROM products WHERE $vendor IS NULL OR vendor_id = $vendor`);
  const moderationCounts = hasModeration ? exact(`SELECT moderation_status AS status, COUNT(*) AS count
    FROM products WHERE $vendor IS NULL OR vendor_id = $vendor GROUP BY moderation_status`) : null;
  const visibility = hasModeration && marketplaceVisibilityApproved === true &&
    hasColumns('products', ['transaction_type', 'rental_price_unit']) &&
    hasColumns('price_tiers', ['tier_id', 'product_id', 'min_qty', 'max_qty', 'harga_satuan'])
    ? exact(`SELECT COUNT(*) AS count FROM (${publicEligibilitySql}) WHERE $vendor IS NULL OR vendor_id=$vendor`) : null;
  const accounts = exact('SELECT role, status_akun AS status, COUNT(*) AS count FROM users GROUP BY role, status_akun');
  const stores = exact('SELECT status_verifikasi AS status, COUNT(*) AS count FROM vendors GROUP BY status_verifikasi');
  const ownStore = db.prepare(`SELECT v.vendor_id AS id, v.status_verifikasi AS verificationStatus, u.status_akun AS accountStatus
    FROM vendors v JOIN users u ON u.user_id = v.user_id WHERE v.user_id = ?`);
  const activity = db.prepare(`SELECT log_id AS id, action, result, ${utc('created_at')} AS createdAt
    FROM activity_logs WHERE result IN ('SUCCESS', 'FAILED') AND createdAt IS NOT NULL
      AND length(action) BETWEEN 1 AND 64 AND action NOT GLOB '*[^A-Z_]*'
    ORDER BY createdAt DESC, log_id DESC LIMIT 5`);

  const hasOrders = ordersApproved === true &&
    hasColumns('orders', ['order_id', 'vendor_id', 'status', 'deleted_at', 'created_at']);
  const statusCounts = hasOrders ? exact(`${intake}
    SELECT status, COUNT(*) AS count FROM (
      SELECT CASE WHEN $start IS NOT NULL AND createdAt IS NULL THEN NULL ELSE status END AS status
      FROM intake WHERE ${inPeriod('createdAt')} OR createdAt IS NULL
    ) GROUP BY status`) : null;
  const recent = hasOrders ? db.prepare(`${intake}
    SELECT id, status, createdAt FROM intake WHERE createdAt IS NOT NULL AND ${inPeriod('createdAt')}
    ORDER BY createdAt DESC, id DESC LIMIT 5`) : null;
  const financials = hasOrders && completionHistoryApproved === true && hasColumns('orders', ['total_harga']) &&
    hasColumns('order_status_histories', ['order_id', 'status_baru', 'changed_at']) ? exact(completion) : null;

  const rfq = hasOrders && rfqWorkflowApproved === true &&
    hasColumns('order_items', ['order_id', 'order_item_id', 'mekanisme_snapshot', 'harga_satuan']) &&
    hasColumns('quotations', ['order_item_id', 'status', 'berlaku_sampai']) ? exact(`${intake}
    SELECT COUNT(*) AS count FROM intake o WHERE o.status='WAITING_QUOTE' AND ${inPeriod('o.createdAt')}
    AND EXISTS (SELECT 1 FROM order_items i WHERE i.order_id=o.id AND i.mekanisme_snapshot='RFQ'
      AND i.harga_satuan IS NULL AND NOT EXISTS (SELECT 1 FROM quotations q WHERE q.order_item_id=i.order_item_id
        AND q.status='OFFERED' AND ${utc('q.berlaku_sampai')} > $now))`) : null;

  return {
    accounts: () => accounts.all(),
    stores: () => stores.all(),
    findOwnStore: userId => ownStore.get(userId) ?? null,
    recentActivity: () => activity.all(),
    products(vendor) {
      return {
        ...productCounts.get({ $vendor: vendor }),
        moderation: moderationCounts?.all({ $vendor: vendor }) ?? null,
        visible: visibility?.get({ $vendor: vendor }).count ?? null,
      };
    },
    orders({ vendor, start, end, now }) {
      const bindings = { $vendor: vendor, $start: start, $end: end };
      let completed = null;
      if (financials) {
        completed = { incomplete: 0n, count: 0n, total: 0n };
        for (const row of financials.iterate(bindings)) {
          completed.incomplete += row.incomplete ?? 1n;
          completed.count += row.count;
          completed.total += row.total;
        }
      }
      return {
        statuses: statusCounts?.all(bindings) ?? null,
        recent: vendor === null ? null : recent?.all(bindings) ?? null,
        financials: completed,
        rfqRequiringAction: vendor === null ? null : rfq?.get({ ...bindings, $now: now }).count ?? null,
      };
    },
  };
}
