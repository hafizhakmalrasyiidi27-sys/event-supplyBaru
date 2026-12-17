import { isImmediateTransactionActive } from '../database/transaction.mjs';

const SCOPES = { ADMIN: '1=?', STUDENT: 'l.user_id=?', VENDOR: 'v.user_id=?' };
const ORDER = `o.order_id AS id, o.list_id AS listId, o.vendor_id AS vendorId, o.kode_order AS code,
  o.status, o.total_harga AS totalIdr, o.tanggal_dibutuhkan AS neededDate, o.created_at AS createdAt,
  o.completed_at AS completedAt, o.confirmed_at AS confirmedAt, v.status_verifikasi AS storeStatus,
  u.role AS vendorRole, u.status_akun AS vendorAccountStatus`;
const QUOTE = `q.quotation_id AS id, q.order_item_id AS orderItemId, q.harga_satuan AS unitPrice,
  q.berlaku_sampai AS expiresAt, q.status, q.created_at AS createdAt`;

export function createOrderWorkflowRepository(db) {
  const statements = Object.fromEntries(Object.entries(SCOPES).map(([role, predicate]) => {
    const from = `FROM orders o JOIN procurement_lists l ON l.list_id=o.list_id
      JOIN vendors v ON v.vendor_id=o.vendor_id JOIN users u ON u.user_id=v.user_id WHERE o.deleted_at IS NULL AND ${predicate}`;
    return [role, {
      count: db.prepare(`SELECT COUNT(*) AS count ${from}`),
      page: db.prepare(`SELECT ${ORDER} ${from} ORDER BY o.order_id DESC LIMIT ? OFFSET ?`),
      detail: db.prepare(`SELECT ${ORDER}, l.user_id AS studentId, v.user_id AS vendorUserId
        ${from} AND o.order_id=?`),
    }];
  }));

  const quotes = db.prepare(`SELECT ${QUOTE} FROM quotations q JOIN order_items i ON i.order_item_id=q.order_item_id
    WHERE i.order_id=? ORDER BY q.quotation_id DESC`);
  const supersede = db.prepare("UPDATE quotations SET status='SUPERSEDED' WHERE order_item_id=? AND status='OFFERED'");
  const offer = db.prepare('INSERT INTO quotations(order_item_id,harga_satuan,berlaku_sampai,created_at) VALUES(?,?,?,?)');
  const decide = db.prepare(`UPDATE quotations SET status=?
    WHERE quotation_id=? AND order_item_id=? AND status='OFFERED'`);
  const price = db.prepare(`UPDATE order_items SET harga_satuan=?, subtotal=?
    WHERE order_item_id=? AND order_id=? AND mekanisme_snapshot='RFQ' AND harga_satuan IS NULL AND subtotal IS NULL`);
  const advance = db.prepare(`UPDATE orders SET status=?, total_harga=?, completed_at=?, confirmed_at=?
    WHERE order_id=? AND status=? AND deleted_at IS NULL`);

  function write(statement, ...values) {
    if (!isImmediateTransactionActive(db)) throw new Error('Order write outside service transaction');
    return statement.run(...values);
  }

  return {
    list(role, userId, limit, offset) {
      const { count, page } = statements[role];
      const owner = role === 'ADMIN' ? 1 : userId;
      return { rows: page.all(owner, limit, offset), totalItems: count.get(owner).count };
    },
    find: (role, userId, orderId) => statements[role].detail.get(role === 'ADMIN' ? 1 : userId, orderId) ?? null,
    quotes: orderId => quotes.all(orderId),
    offer(itemId, unitPrice, expiresAt, now) {
      write(supersede, itemId);
      const result = write(offer, itemId, unitPrice, expiresAt, now);
      if (result.changes !== 1) throw new Error('Quotation insert failed');
      return result.lastInsertRowid;
    },
    decide: (quoteId, itemId, status) => write(decide, status, quoteId, itemId).changes,
    price: (orderId, itemId, unitPrice, subtotal) => write(price, unitPrice, subtotal, itemId, orderId).changes,
    advance: (order, status, totalIdr, completedAt, confirmedAt) =>
      write(advance, status, totalIdr, completedAt, confirmedAt, order.id, order.status).changes,
  };
}
