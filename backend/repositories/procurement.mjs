import { isImmediateTransactionActive } from '../database/transaction.mjs';

const LIST = `l.list_id AS id, l.nama_event AS eventName, l.organisasi AS organization,
  l.tanggal_event AS eventDate, l.lokasi AS location, l.anggaran AS budgetIdr, l.status`;
const ITEM = `i.item_id AS id, i.product_id AS productId, i.qty, i.spesifikasi_custom AS customSpecification,
  i.estimasi_harga_satuan AS estimatedUnitPrice, i.rental_start_date AS rentalStartDate,
  i.rental_end_date AS rentalEndDate, i.service_scheduled_at AS serviceScheduledAt`;

export function createProcurementRepository(db) {
  const count = db.prepare('SELECT COUNT(*) AS count FROM procurement_lists WHERE user_id = ?');
  const page = db.prepare(`SELECT ${LIST} FROM procurement_lists l WHERE l.user_id=?
    ORDER BY l.list_id DESC LIMIT ? OFFSET ?`);
  const list = db.prepare(`SELECT ${LIST}, EXISTS(SELECT 1 FROM orders o WHERE o.list_id=l.list_id) AS hasOrders
    FROM procurement_lists l WHERE l.list_id=? AND l.user_id=?`);
  const items = db.prepare(`SELECT ${ITEM} FROM procurement_items i WHERE i.list_id=? ORDER BY i.item_id`);
  const item = db.prepare(`SELECT ${ITEM} FROM procurement_items i WHERE i.list_id=? AND i.item_id=?`);
  const matching = db.prepare(`SELECT ${ITEM} FROM procurement_items i
    WHERE i.list_id=? AND i.product_id=? AND (? IS NULL OR i.item_id<>?)`);
  const createList = db.prepare(`INSERT INTO procurement_lists
    (user_id,nama_event,organisasi,tanggal_event,lokasi,anggaran,status) VALUES (?,?,?,?,?,?,'DRAFT')`);
  const updateList = db.prepare(`UPDATE procurement_lists SET nama_event=?, organisasi=?, tanggal_event=?, lokasi=?, anggaran=?
    WHERE list_id=? AND user_id=?`);
  const createItem = db.prepare(`INSERT INTO procurement_items
    (list_id,product_id,qty,spesifikasi_custom,estimasi_harga_satuan,rental_start_date,rental_end_date,service_scheduled_at)
    VALUES (?,?,?,?,?,?,?,?)`);
  const updateItem = db.prepare(`UPDATE procurement_items SET qty=?, spesifikasi_custom=?, estimasi_harga_satuan=?,
    rental_start_date=?, rental_end_date=?, service_scheduled_at=? WHERE list_id=? AND item_id=?`);
  const removeItem = db.prepare('DELETE FROM procurement_items WHERE list_id=? AND item_id=?');

  function write(statement, ...params) {
    if (!isImmediateTransactionActive(db)) throw new Error('Procurement writes require a service transaction');
    const result = statement.run(...params);
    if (result.changes !== 1) throw new Error('Expected one changed row');
    return result.lastInsertRowid;
  }

  const listValues = row => [row.eventName, row.organization, row.eventDate, row.location, row.budgetIdr];
  const itemValues = row => [row.qty, row.customSpecification, row.estimatedUnitPrice,
    row.rentalStartDate, row.rentalEndDate, row.serviceScheduledAt];

  return {
    listOwned: (userId, limit, offset) => ({ rows: page.all(userId, limit, offset), totalItems: count.get(userId).count }),
    findOwned: (userId, listId) => list.get(listId, userId) ?? null,
    listItems: listId => items.all(listId),
    findItem: (listId, itemId) => item.get(listId, itemId) ?? null,
    itemsForProduct: (listId, productId, excludeId) => matching.all(listId, productId, excludeId, excludeId),
    insertList: (userId, row) => write(createList, userId, ...listValues(row)),
    updateList: (userId, listId, row) => write(updateList, ...listValues(row), listId, userId),
    insertItem: (listId, row) => write(createItem, listId, row.productId, ...itemValues(row)),
    updateItem: (listId, itemId, row) => write(updateItem, ...itemValues(row), listId, itemId),
    removeItem: (listId, itemId) => write(removeItem, listId, itemId),
  };
}
