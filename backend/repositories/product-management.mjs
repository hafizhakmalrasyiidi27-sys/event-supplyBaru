import { isImmediateTransactionActive } from '../database/transaction.mjs';
import { isProductInteger } from '../utils/product-management-validation.mjs';

// Preserve malformed legacy numbers as internal text so SQLite never coerces them to unsafe JS integers.
function safeAmount(column) {
  return `CASE WHEN typeof(${column}) = 'integer' AND ${column} BETWEEN 0 AND 9007199254740991
    THEN ${column} ELSE CAST(${column} AS TEXT) END`;
}

const PRODUCT_COLUMNS = `
  p.product_id AS id, p.nama AS name, c.category_id AS categoryId,
  c.nama AS categoryName, v.vendor_id AS vendorId, v.nama_vendor AS vendorName,
  v.status_verifikasi AS verificationStatus, u.status_akun AS accountStatus,
  u.role AS ownerRole, p.transaction_type AS transactionType,
  p.mekanisme AS mechanism, p.satuan AS unit, ${safeAmount('p.min_order')} AS minOrder,
  ${safeAmount('p.harga_mulai')} AS startingPrice, ${safeAmount('p.stok')} AS stock, p.rental_price_unit AS rentalPriceUnit,
  p.is_active AS isActive, p.moderation_status AS moderationStatus, p.updated_at AS updatedAt`;
const JOIN_PRODUCT = `
  LEFT JOIN categories c ON c.category_id = p.category_id
  LEFT JOIN vendors v ON v.vendor_id = p.vendor_id
  LEFT JOIN users u ON u.user_id = v.user_id`;
const FILTER_COLUMNS = { categoryId: 'category_id', transactionType: 'transaction_type',
  mechanism: 'mekanisme', isPublished: 'is_active', moderationStatus: 'moderation_status' };
const ADMIN_FILTERS = { vendorId: 'v.vendor_id', accountStatus: 'u.status_akun', verificationStatus: 'v.status_verifikasi' };
const MODERATION_ACTIONS = new Set(['PRODUCT_MODERATION_LOCKED', 'PRODUCT_MODERATION_UNLOCKED']);
const UPDATE_COLUMNS = { name: 'nama', description: 'spesifikasi', categoryId: 'category_id',
  mechanism: 'mekanisme', minOrder: 'min_order', startingPrice: 'harga_mulai', isActive: 'is_active' };
const ACTIONS = new Set([
  'VENDOR_PRODUCT_CREATED', 'VENDOR_PRODUCT_UPDATED', 'VENDOR_PRODUCT_PRICE_TIERS_REPLACED',
  'VENDOR_PRODUCT_PUBLISHED', 'VENDOR_PRODUCT_UNPUBLISHED', 'VENDOR_PRODUCT_STOCK_UPDATED',
]);

export function hasProductManagementPersistence(db) {
  const column = db.prepare('SELECT 1 FROM pragma_table_info(?) WHERE name = ?');
  return column.get('products', 'moderation_status') !== undefined &&
    column.get('activity_logs', 'target_product_id') !== undefined;
}

export function createProductManagementRepository(db, { persistenceApproved = false } = {}) {
  const store = db.prepare(`SELECT vendor_id AS id, status_verifikasi AS verificationStatus
    FROM vendors WHERE user_id = ?`);
  const category = db.prepare('SELECT 1 FROM categories WHERE category_id = ?');
  const reference = {
    findStoreByUserId: userId => store.get(userId) ?? null,
    categoryExists: id => category.get(id) !== undefined,
  };
  if (!persistenceApproved || !hasProductManagementPersistence(db)) return { ...reference, managed: null };

  const find = db.prepare(`SELECT ${PRODUCT_COLUMNS}, p.spesifikasi AS description
    FROM products p ${JOIN_PRODUCT} WHERE p.vendor_id = ? AND p.product_id = ?`);
  const findAdmin = db.prepare(`SELECT ${PRODUCT_COLUMNS}, p.spesifikasi AS description, u.user_id AS ownerUserId
    FROM products p ${JOIN_PRODUCT} WHERE p.product_id = ?`);
  const tierSelect = `SELECT ${safeAmount('t.min_qty')} AS minQty,
    ${safeAmount('t.max_qty')} AS maxQty, ${safeAmount('t.harga_satuan')} AS unitPrice
    FROM price_tiers t JOIN products p ON p.product_id = t.product_id`;
  const tierOrder = 'ORDER BY t.min_qty, t.tier_id';
  const tiers = db.prepare(`${tierSelect}
    WHERE p.vendor_id = ? AND p.product_id = ? AND p.mekanisme = 'TIERED' ${tierOrder}`);
  const adminTiers = db.prepare(`${tierSelect}
    WHERE p.product_id = ? AND p.mekanisme = 'TIERED' ${tierOrder}`);
  const moderate = db.prepare(`UPDATE products
    SET moderation_status = ?, is_active = 0, updated_at = ?
    WHERE product_id = ? AND vendor_id = ?`);
  const insert = db.prepare(`INSERT INTO products (vendor_id, category_id, nama, spesifikasi, satuan,
    mekanisme, jenis, transaction_type, rental_price_unit, min_order, harga_mulai, stok,
    is_active, moderation_status, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'UNLOCKED', ?)`);
  const removeTiers = db.prepare(`DELETE FROM price_tiers WHERE product_id = (
    SELECT product_id FROM products WHERE vendor_id = ? AND product_id = ?)`);
  const addTier = db.prepare(`INSERT INTO price_tiers (product_id, min_qty, max_qty, harga_satuan)
    SELECT product_id, ?, ?, ? FROM products
    WHERE vendor_id = ? AND product_id = ? AND mekanisme = 'TIERED'`);
  const audit = db.prepare(`INSERT INTO activity_logs (actor_id, target_user_id, target_product_id, action, result)
    VALUES (?, ?, ?, ?, 'SUCCESS')`);

  function requireWrite() {
    if (!isImmediateTransactionActive(db)) throw new Error('Product writes require a service transaction');
  }

  function list(where, values, { search, page, limit, ...filters }, administrative = false) {
    if (search !== undefined) {
      where.push('(instr(lower(p.nama), lower(?)) > 0 OR instr(lower(p.spesifikasi), lower(?)) > 0)');
      values.push(search, search);
    }
    for (const [key, column] of Object.entries(FILTER_COLUMNS)) {
      if (!Object.hasOwn(filters, key)) continue;
      where.push(`p.${column} = ?`);
      values.push(key === 'isPublished' ? Number(filters[key]) : filters[key]);
    }
    if (administrative) {
      for (const [key, column] of Object.entries(ADMIN_FILTERS)) {
        if (!Object.hasOwn(filters, key)) continue;
        where.push(`${column} = ?`);
        values.push(filters[key]);
      }
    }
    const predicate = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const rows = db.prepare(`WITH filtered AS (
        SELECT p.product_id, p.updated_at FROM products p ${JOIN_PRODUCT} ${predicate}
      ), total AS (SELECT COUNT(*) AS totalItems FROM filtered),
      paged AS (
        SELECT product_id, updated_at FROM filtered ORDER BY updated_at DESC, product_id DESC LIMIT ? OFFSET ?
      )
      SELECT total.totalItems, ${PRODUCT_COLUMNS}
      FROM total LEFT JOIN paged ON 1 LEFT JOIN products p ON p.product_id = paged.product_id
      ${JOIN_PRODUCT} ORDER BY paged.updated_at DESC, paged.product_id DESC`
    ).all(...values, limit, (page - 1) * limit);
    return { totalItems: rows[0].totalItems, rows: rows.filter(row => row.id !== null) };
  }

  function insertDraft(vendorId, data, updatedAt) {
    requireWrite();
    const { transactionType: type } = data;
    const result = insert.run(vendorId, data.categoryId, data.name, data.description ?? null,
      data.unit, data.mechanism, type === 'SERVICE' ? 'SERVICE' : 'GOODS', type,
      type === 'RENTAL' ? 'DAY' : null, data.minOrder, data.rfqStartingPrice ?? null,
      type === 'SERVICE' ? null : (data.stock ?? 0), updatedAt);
    if (result.changes !== 1 || !isProductInteger(result.lastInsertRowid)) throw new Error('Expected one new product');
    return result.lastInsertRowid;
  }

  function updateOwned(vendorId, id, changes, updatedAt) {
    requireWrite();
    const keys = Object.keys(changes);
    if (keys.some(key => !Object.hasOwn(UPDATE_COLUMNS, key))) throw new TypeError('Unsupported product column');
    const set = keys.map(key => `${UPDATE_COLUMNS[key]} = ?`);
    set.push('updated_at = ?');
    const result = db.prepare(`UPDATE products SET ${set.join(', ')} WHERE vendor_id = ? AND product_id = ?`)
      .run(...keys.map(key => changes[key]), updatedAt, vendorId, id);
    if (result.changes !== 1) throw new Error('Expected one updated product');
  }

  function replaceTiers(vendorId, id, rows) {
    requireWrite();
    removeTiers.run(vendorId, id);
    for (const tier of rows) {
      if (addTier.run(tier.minQty, tier.maxQty, tier.unitPrice, vendorId, id).changes !== 1) {
        throw new Error('Expected one inserted tier');
      }
    }
  }

  function recordActivity(userId, productId, action) {
    requireWrite();
    if (!ACTIONS.has(action)) throw new TypeError('Unsupported product action');
    if (audit.run(userId, userId, productId, action).changes !== 1) throw new Error('Expected one activity log');
  }

  function updateModeration(id, vendorId, locked, updatedAt) {
    requireWrite();
    if (typeof locked !== 'boolean') throw new TypeError('Invalid moderation action');
    if (moderate.run(locked ? 'LOCKED' : 'UNLOCKED', updatedAt, id, vendorId).changes !== 1) {
      throw new Error('Expected one moderated product');
    }
  }

  function recordModeration(actorId, ownerId, productId, action) {
    requireWrite();
    if (!MODERATION_ACTIONS.has(action) || ![actorId, ownerId, productId].every(id => isProductInteger(id))) {
      throw new TypeError('Invalid moderation audit');
    }
    if (audit.run(actorId, ownerId, productId, action).changes !== 1) throw new Error('Expected one moderation log');
  }

  return { ...reference, managed: {
    listOwned: (vendorId, filters) => list(['p.vendor_id = ?'], [vendorId], filters),
    listForAdmin: filters => list([], [], filters, true),
    findForAdminById: id => findAdmin.get(id) ?? null,
    listTiersForAdmin: id => adminTiers.all(id),
    updateModeration, recordModeration,
    findOwnedById: (vendorId, id) => find.get(vendorId, id) ?? null,
    listOwnedTiers: (vendorId, id) => tiers.all(vendorId, id),
    insertDraft, updateOwned, replaceTiers, recordActivity,
  } };
}
