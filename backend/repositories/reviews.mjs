import { isImmediateTransactionActive } from '../database/transaction.mjs';

export function createReviewsRepository(db) {
  const from = `FROM reviews r JOIN orders o ON o.order_id=r.order_id
    WHERE o.deleted_at IS NULL AND o.status='COMPLETED'`;
  const fields = 'r.review_id AS id, r.order_id AS orderId, r.rating, r.komentar AS comment, r.created_at AS createdAt';
  const find = db.prepare(`SELECT ${fields} ${from} AND r.order_id=?`);
  const summary = db.prepare(`SELECT COUNT(*) AS reviewCount, AVG(r.rating) AS averageRating,
    COUNT(*) FILTER (WHERE typeof(r.rating)<>'integer' OR r.rating NOT BETWEEN 1 AND 5) AS invalid
    ${from} AND o.vendor_id=?`);
  const page = db.prepare(`SELECT ${fields} ${from} AND o.vendor_id=? ORDER BY r.review_id DESC LIMIT ? OFFSET ?`);
  const insert = db.prepare('INSERT INTO reviews(order_id,rating,komentar,created_at) VALUES(?,?,?,?) ON CONFLICT(order_id) DO NOTHING');
  return {
    find: orderId => find.get(orderId) ?? null,
    list: (vendorId, limit, offset) => ({
      ...summary.get(vendorId), items: page.all(vendorId, limit, offset),
    }),
    insert(orderId, rating, comment, createdAt) {
      if (!isImmediateTransactionActive(db)) throw new Error('Review write outside transaction');
      return insert.run(orderId, rating, comment, createdAt).changes;
    },
  };
}
