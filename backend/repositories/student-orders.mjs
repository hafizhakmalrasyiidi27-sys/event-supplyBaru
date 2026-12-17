import { isImmediateTransactionActive } from '../database/transaction.mjs';

const ORDERS = `o.order_id AS id, o.list_id AS listId, o.vendor_id AS vendorId, o.kode_order AS code,
  o.status, o.total_harga AS totalIdr, o.tanggal_dibutuhkan AS neededDate, o.created_at AS createdAt`;
const OWNED = 'FROM orders o JOIN procurement_lists l ON l.list_id=o.list_id WHERE l.user_id=? AND o.deleted_at IS NULL';
const SNAPSHOT = `product_id AS productId, nama_produk_snapshot AS productName, satuan_snapshot AS unit,
  mekanisme_snapshot AS mechanism, transaction_type_snapshot AS transactionType, qty,
  spesifikasi AS customSpecification, harga_satuan AS unitPrice, subtotal, rental_start_date AS rentalStartDate,
  rental_end_date AS rentalEndDate, rental_days AS rentalDays, rental_price_unit_snapshot AS rentalPriceUnit,
  service_scheduled_at AS serviceScheduledAt, stock_state AS stockState`;

export function createStudentOrdersRepository(db) {
  const count = db.prepare(`SELECT COUNT(*) AS count ${OWNED}`);
  const page = db.prepare(`SELECT ${ORDERS} ${OWNED} ORDER BY o.order_id DESC LIMIT ? OFFSET ?`);
  const byId = db.prepare(`SELECT ${ORDERS} ${OWNED} AND o.order_id=?`);
  const items = db.prepare(`SELECT order_item_id AS id, ${SNAPSHOT} FROM order_items WHERE order_id=? ORDER BY order_item_id`);
  const history = db.prepare(`SELECT history_id AS id, status_baru AS status, changed_at AS changedAt, changed_by AS actorId
    FROM order_status_histories WHERE order_id=? ORDER BY history_id`);
  const addOrder = db.prepare(`INSERT INTO orders(list_id,vendor_id,kode_order,status,total_harga,tanggal_dibutuhkan,created_at)
    VALUES (?,?,?,?,?,?,?)`);
  const addItem = db.prepare(`INSERT INTO order_items(order_id,product_id,nama_produk_snapshot,satuan_snapshot,
    mekanisme_snapshot,transaction_type_snapshot,qty,spesifikasi,harga_satuan,subtotal,rental_start_date,
    rental_end_date,rental_days,rental_price_unit_snapshot,service_scheduled_at,stock_state)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const addHistory = db.prepare(`INSERT INTO order_status_histories(order_id,changed_by,status_baru,changed_at) VALUES(?,?,?,?)`);
  const submit = db.prepare("UPDATE procurement_lists SET status='SUBMITTED' WHERE list_id=? AND user_id=? AND status='DRAFT'");
  const countForList = db.prepare('SELECT COUNT(*) AS count FROM orders WHERE list_id=?');

  function write(statement, ...args) {
    if (!isImmediateTransactionActive(db)) throw new Error('Checkout write outside transaction');
    const result = statement.run(...args);
    if (result.changes !== 1) throw new Error('Expected one checkout row');
    return result.lastInsertRowid;
  }

  return {
    listOwned: (userId, limit, offset) => ({ rows: page.all(userId, limit, offset), totalItems: count.get(userId).count }),
    findOwned: (userId, id) => byId.get(userId, id) ?? null,
    items: id => items.all(id),
    history: id => history.all(id),
    countForList: id => countForList.get(id).count,
    submit: (id, userId) => write(submit, id, userId),
    insertOrder: row => write(addOrder, row.listId, row.vendorId, row.code, row.status, row.totalIdr, row.neededDate, row.createdAt),
    insertItem: (orderId, row) => write(addItem, orderId, row.productId, row.productName, row.unit, row.mechanism,
      row.transactionType, row.qty, row.customSpecification, row.unitPrice, row.subtotal, row.rentalStartDate,
      row.rentalEndDate, row.rentalDays, row.rentalPriceUnit, row.serviceScheduledAt, row.stockState),
    insertHistory: (orderId, actorId, status, changedAt) => write(addHistory, orderId, actorId, status, changedAt),
  };
}
