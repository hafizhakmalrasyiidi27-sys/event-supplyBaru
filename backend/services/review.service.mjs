import { createTransactionRunner } from '../database/transaction.mjs';
import { createActivityLogsRepository } from '../repositories/activity-logs.mjs';
import { createOrderWorkflowRepository } from '../repositories/order-workflow.mjs';
import { createReviewsRepository } from '../repositories/reviews.mjs';
import { isValidUtcTimestamp } from '../repositories/utc-timestamp.mjs';
import { AppError } from '../utils/app-error.mjs';
import { requireManagementValidation } from '../utils/management-validation.mjs';
import { isProcurementInteger, validateProcurementQuery, validateStudentOrderParams } from '../utils/procurement-validation.mjs';
import { createTransactionalAuthorization } from './transactional-authorization.mjs';

const validRating = rating => isProcurementInteger(rating) && rating <= 5;
const validComment = comment => typeof comment === 'string' && [...comment].length <= 1000 && !/[\p{Cc}]/u.test(comment);
function fail(status, publicCode, publicMessage) {
  throw new AppError({ status, publicCode, publicMessage });
}
function validatedReview(row) {
  if (!row || !isProcurementInteger(row.id) || !isProcurementInteger(row.orderId) || !validRating(row.rating) ||
      (row.comment !== null && !validComment(row.comment)) || !isValidUtcTimestamp(row.createdAt)) {
    throw new Error('Invalid persisted review');
  }
  return row;
}

export function createReviewService({ db, now = Date.now }) {
  const run = createTransactionRunner(db);
  const authorize = createTransactionalAuthorization({ db, now });
  const orders = createOrderWorkflowRepository(db);
  const reviews = createReviewsRepository(db);
  const audit = createActivityLogsRepository(db);
  const store = db.prepare('SELECT vendor_id AS id FROM vendors WHERE user_id=?');

  function asActor(auth, role, operation) {
    try {
      return run(() => operation(authorize(auth, role)));
    } catch (error) {
      if (error instanceof AppError) throw error;
      if (error?.code === 'ERR_SQLITE_ERROR' && (error.errcode & 255) === 5) throw new AppError({ status: 503 });
      throw new AppError();
    }
  }

  function ownOrder(actor, params, query) {
    const { orderId } = requireManagementValidation(validateStudentOrderParams(params), 'params');
    requireManagementValidation(validateProcurementQuery(query), 'query');
    const order = orders.find('STUDENT', actor.userId, orderId);
    if (!order) fail(404, 'ORDER_NOT_FOUND', 'Order not found');
    return order;
  }

  return {
    get: (auth, params, query) => asActor(auth, 'STUDENT', actor => {
      const order = ownOrder(actor, params, query);
      const review = reviews.find(order.id);
      if (!review) fail(404, 'REVIEW_NOT_FOUND', 'Review not found');
      return validatedReview(review);
    }),
    create: (auth, params, query, body) => asActor(auth, 'STUDENT', actor => {
      const order = ownOrder(actor, params, query);
      const rawComment = body?.comment;
      if (!body || ![Object.prototype, null].includes(Object.getPrototypeOf(body)) ||
          Reflect.ownKeys(body).some(key => !['rating', 'comment'].includes(key)) || !validRating(body.rating) ||
          (rawComment !== undefined && rawComment !== null && !validComment(rawComment))) {
        requireManagementValidation({ errors: [{ field: 'body', message: 'Expected rating 1–5 and optional comment of at most 1000 characters' }] }, 'body');
      }
      if (order.status !== 'COMPLETED') fail(409, 'REVIEW_ORDER_NOT_COMPLETED', 'Only completed orders can be reviewed');
      const comment = rawComment?.trim() || null;
      const createdAt = new Date(now()).toISOString();
      if (reviews.insert(order.id, body.rating, comment, createdAt) !== 1) fail(409, 'REVIEW_ALREADY_EXISTS', 'Order already has a review');
      audit.createActivityLog({ actorId: actor.userId, targetUserId: order.vendorUserId, action: 'ORDER_REVIEW_CREATED', result: 'SUCCESS' });
      const saved = validatedReview(reviews.find(order.id));
      if (saved.rating !== body.rating || saved.comment !== comment || saved.createdAt !== createdAt) throw new Error('Review reread mismatch');
      return saved;
    }),
    list: (auth, query) => asActor(auth, 'VENDOR', actor => {
      const { page, limit } = requireManagementValidation(validateProcurementQuery(query, true), 'query');
      const vendor = store.get(actor.userId);
      if (!vendor) fail(404, 'VENDOR_PROFILE_NOT_FOUND', 'Vendor profile not found');
      const { items, reviewCount, averageRating, invalid } = reviews.list(vendor.id, limit, (page - 1) * limit);
      if (invalid !== 0 || !isProcurementInteger(reviewCount, 0)) throw new Error('Invalid review aggregate');
      return { items: items.map(validatedReview), reviewCount, averageRating,
        pagination: { page, limit, totalItems: reviewCount, totalPages: Math.ceil(reviewCount / limit) } };
    }),
  };
}
