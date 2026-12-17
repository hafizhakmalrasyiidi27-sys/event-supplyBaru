import { createTransactionRunner, isImmediateTransactionActive } from '../database/transaction.mjs';
import { createProductsRepository } from '../repositories/products.mjs';
import { applyConfirmationInventory } from './confirm-order-inventory.mjs';
import { createActivityLogsRepository } from '../repositories/activity-logs.mjs';
import { createOrderWorkflowRepository } from '../repositories/order-workflow.mjs';
import { createStudentOrdersRepository } from '../repositories/student-orders.mjs';
import { isValidUtcTimestamp } from '../repositories/utc-timestamp.mjs';
import { AppError } from '../utils/app-error.mjs';
import { requireManagementValidation } from '../utils/management-validation.mjs';
import { isCalendarDate, isProcurementInteger, validateProcurementQuery, validateStudentOrderParams } from '../utils/procurement-validation.mjs';
import { mapStudentOrder, mapStudentOrderEvent, mapStudentOrderItem } from '../utils/student-order-mapper.mjs';
import { createTransactionalAuthorization } from './transactional-authorization.mjs';

const TRANSITIONS = {
  VENDOR: { PENDING: 'REJECTED', CONFIRMED: 'PROCESSING', PROCESSING: 'COMPLETED' },
  STUDENT: { WAITING_QUOTE: 'CANCELLED', PENDING: 'CANCELLED' },
};
const MAX_AMOUNT = BigInt(Number.MAX_SAFE_INTEGER);

function fail(status, publicCode, publicMessage) {
  throw new AppError({ status, publicCode, publicMessage });
}

function conflict() {
  fail(409, 'ORDER_STATE_CONFLICT', 'Order or quotation state has changed or is ineligible');
}

function invalid(field) {
  requireManagementValidation({ errors: [{ field, message: 'Invalid or unsupported value' }] }, 'body');
}

function bodyFields(body, fields) {
  if (!body || ![Object.prototype, null].includes(Object.getPrototypeOf(body)) ||
      Reflect.ownKeys(body).length !== fields.length || !fields.every(key => Object.hasOwn(body, key))) invalid('body');
  return body;
}

function checkedAmount(amount) {
  if (amount > MAX_AMOUNT) fail(409, 'ORDER_TOTAL_OVERFLOW', 'Order total exceeds the supported range');
  return Number(amount);
}

function verifyVendor(order) {
  if (order.storeStatus !== 'VERIFIED' || order.vendorRole !== 'VENDOR' || order.vendorAccountStatus !== 'ACTIVE') conflict();
}

function validateFinancials(lines, quotes) {
  if (!lines.length) throw new Error('Order has no lines');
  const accepted = new Map();
  for (const quote of quotes.filter(row => row.status === 'ACCEPTED')) {
    if (accepted.has(quote.orderItemId) || !isProcurementInteger(quote.unitPrice, 0)) throw new Error('Invalid accepted quotation');
    accepted.set(quote.orderItemId, quote.unitPrice);
  }
  let total = 0n;
  let complete = true;
  for (const row of lines) {
    if (row.transactionType === 'RENTAL') {
      if (!isCalendarDate(row.rentalStartDate) || !isCalendarDate(row.rentalEndDate) ||
          (Date.parse(row.rentalEndDate) - Date.parse(row.rentalStartDate)) / 86400000 !== row.rentalDays ||
          row.rentalPriceUnit !== 'DAY' || row.stockState !== null || row.serviceScheduledAt !== null) {
        throw new Error('Invalid rental snapshot');
      }
    } else if (row.rentalStartDate !== null || row.rentalEndDate !== null || row.rentalDays !== null ||
        row.rentalPriceUnit !== null ||
        (row.transactionType === 'PURCHASE' && (row.stockState === null || row.serviceScheduledAt !== null)) ||
        (row.transactionType === 'SERVICE' && (row.stockState !== null || !isValidUtcTimestamp(row.serviceScheduledAt))) ||
        !['PURCHASE', 'SERVICE'].includes(row.transactionType)) {
      throw new Error('Invalid transaction snapshot');
    }
    const quote = accepted.get(row.id);
    if (row.mechanism === 'RFQ' && row.unitPrice === null && row.subtotal === null && quote === undefined) {
      complete = false;
      continue;
    }
    if (row.unitPrice === null || row.subtotal === null ||
        (row.mechanism === 'RFQ' ? quote !== row.unitPrice : quote !== undefined)) throw new Error('Invalid order price');
    accepted.delete(row.id);
    const subtotal = BigInt(row.unitPrice) * BigInt(row.qty) * BigInt(row.rentalDays ?? 1);
    if (checkedAmount(subtotal) !== row.subtotal) throw new Error('Invalid order subtotal');
    total += subtotal;
  }
  if (accepted.size) throw new Error('Unmatched accepted quotation');
  const amount = checkedAmount(total);
  return complete ? amount : null;
}

export function createOrderWorkflowService({ db, now = Date.now, createInventoryRepository }) {
  const run = createTransactionRunner(db);
  const authorize = createTransactionalAuthorization({ db, now });
  const repository = createOrderWorkflowRepository(db);
  const snapshots = createStudentOrdersRepository(db);
  const audit = createActivityLogsRepository(db);
  const inventory = createInventoryRepository?.(db, { assertWriteTransaction() {
    if (!isImmediateTransactionActive(db)) throw new Error('Inventory requires immediate transaction');
  } });
  const products = inventory ? createProductsRepository(db) : null;

  function asActor(auth, role, operation) {
    try {
      return run(() => operation(authorize(auth, role)));
    } catch (error) {
      if (error instanceof AppError) throw error;
      if (error?.code === 'ERR_SQLITE_ERROR' && (error.errcode & 255) === 5) throw new AppError({ status: 503 });
      throw new AppError();
    }
  }

  function owned(actor, orderId) {
    const order = repository.find(actor.role, actor.userId, orderId);
    if (!order) fail(404, 'ORDER_NOT_FOUND', 'Order not found');
    return order;
  }

  function detail(actor, orderId) {
    const order = owned(actor, orderId);
    return { ...mapStudentOrder(order), items: snapshots.items(orderId).map(mapStudentOrderItem),
      history: snapshots.history(orderId).map(mapStudentOrderEvent) };
  }

  function onOrder(auth, role, params, query, operation) {
    return asActor(auth, role, actor => {
      const { orderId } = requireManagementValidation(validateStudentOrderParams({ orderId: params.orderId }), 'params');
      requireManagementValidation(validateProcurementQuery(query), 'query');
      return operation(actor, owned(actor, orderId));
    });
  }

  function log(actor, order, action) {
    audit.createActivityLog({
      actorId: actor.userId, targetUserId: actor.role === 'STUDENT' ? order.vendorUserId : order.studentId,
      action, result: 'SUCCESS',
    });
  }

  function advance(actor, order, status, totalIdr, at) {
    const completedAt = status === 'COMPLETED' ? at : order.completedAt;
    const confirmedAt = status === 'CONFIRMED' ? at : order.confirmedAt;
    if (repository.advance(order, status, totalIdr, completedAt, confirmedAt) !== 1) conflict();
    const historyId = snapshots.insertHistory(order.id, actor.userId, status, at);
    const saved = owned(actor, order.id);
    const history = snapshots.history(order.id).at(-1);
    if (saved.status !== status || saved.totalIdr !== totalIdr || saved.completedAt !== completedAt ||
        saved.confirmedAt !== confirmedAt ||
        history?.id !== historyId || history.status !== status || history.actorId !== actor.userId || history.changedAt !== at) {
      throw new Error('Order transition reread mismatch');
    }
  }

  function financials(order) {
    return validateFinancials(snapshots.items(order.id).map(mapStudentOrderItem), repository.quotes(order.id));
  }

  function verifyTotal(order) {
    const expected = financials(order);
    if (expected !== order.totalIdr || (order.status === 'WAITING_QUOTE' && expected !== null) ||
        (['PENDING', 'CONFIRMED', 'PROCESSING', 'COMPLETED', 'REJECTED'].includes(order.status) && expected === null)) {
      throw new Error('Invalid persisted order total');
    }
  }

  function rfqItem(order, itemId) {
    const item = snapshots.items(order.id).find(row => row.id === itemId);
    if (!item) fail(404, 'ORDER_ITEM_NOT_FOUND', 'Order item not found');
    if (order.status !== 'WAITING_QUOTE' || item.mechanism !== 'RFQ' ||
        item.unitPrice !== null || item.subtotal !== null) conflict();
    return mapStudentOrderItem(item);
  }

  function quotation(order, quoteId) {
    const quote = repository.quotes(order.id).find(row => row.id === quoteId);
    if (!quote) fail(404, 'QUOTATION_NOT_FOUND', 'Quotation not found');
    return quote;
  }

  return {
    list: (auth, role, query) => asActor(auth, role, actor => {
      const { page, limit } = requireManagementValidation(validateProcurementQuery(query, true), 'query');
      const { rows, totalItems } = repository.list(role, actor.userId, limit, (page - 1) * limit);
      return { items: rows.map(mapStudentOrder), pagination: { page, limit, totalItems, totalPages: Math.ceil(totalItems / limit) } };
    }),
    detail: (auth, role, params, query) => onOrder(auth, role, params, query, (actor, order) => detail(actor, order.id)),
    transition: (auth, role, params, body, query) => onOrder(auth, role, params, query, (actor, order) => {
      const { status } = bodyFields(body, ['status']);
      if (typeof status !== 'string') invalid('status');
      const confirming = role === 'VENDOR' && status === 'CONFIRMED' && inventory && order.status === 'PENDING';
      if (!confirming && TRANSITIONS[role]?.[order.status] !== status) conflict();
      if (role === 'VENDOR') verifyVendor(order);
      verifyTotal(order);
      const items = snapshots.items(order.id).map(mapStudentOrderItem);
      const fulfilled = ['CONFIRMED', 'PROCESSING', 'COMPLETED'].includes(order.status);
      if (items.some(item => item.transactionType === 'PURCHASE' &&
          item.stockState !== (fulfilled ? 'DEDUCTED' : 'NOT_APPLIED'))) conflict();
      const instant = now();
      const verifyInventory = confirming ? applyConfirmationInventory({ inventory, products, order, items, instant }) : null;
      log(actor, order, 'ORDER_STATUS_UPDATED');
      advance(actor, order, status, order.totalIdr, new Date(instant).toISOString());
      const result = detail(actor, order.id);
      if (confirming) {
        verifyInventory();
        if (result.items.some(item => item.transactionType === 'PURCHASE' && item.stockState !== 'DEDUCTED')) {
          throw new Error('Order item stock reread mismatch');
        }
      }
      if (result.status !== status || result.totalIdr !== order.totalIdr) throw new Error('Order audit reread mismatch');
      return result;
    }),
    listQuotes: (auth, role, params, query) => onOrder(auth, role, params, query,
      (_actor, order) => repository.quotes(order.id)),
    offer: (auth, params, body, query) => onOrder(auth, 'VENDOR', params, query, (actor, order) => {
      const { orderItemId, unitPrice, expiresAt } = bodyFields(body, ['orderItemId', 'unitPrice', 'expiresAt']);
      if (!isProcurementInteger(orderItemId)) invalid('orderItemId');
      if (!isProcurementInteger(unitPrice, 0)) invalid('unitPrice');
      const instant = now();
      if (!isValidUtcTimestamp(expiresAt) || Date.parse(expiresAt) <= instant) invalid('expiresAt');
      verifyVendor(order);
      verifyTotal(order);
      const item = rfqItem(order, orderItemId);
      checkedAmount(BigInt(unitPrice) * BigInt(item.qty) * BigInt(item.rentalDays ?? 1));
      const createdAt = new Date(instant).toISOString();
      const id = repository.offer(orderItemId, unitPrice, expiresAt, createdAt);
      log(actor, order, 'QUOTATION_OFFERED');
      const saved = quotation(order, id);
      if (saved.orderItemId !== orderItemId || saved.unitPrice !== unitPrice || saved.expiresAt !== expiresAt ||
          saved.createdAt !== createdAt || saved.status !== 'OFFERED') throw new Error('Quotation reread mismatch');
      return saved;
    }),
    reject: (auth, params, body, query) => onOrder(auth, 'STUDENT', params, query, (actor, order) => {
      const { quotationId } = bodyFields(body, ['quotationId']);
      if (!isProcurementInteger(quotationId)) invalid('quotationId');
      const quote = quotation(order, quotationId);
      if (quote.status !== 'OFFERED' || !isValidUtcTimestamp(quote.expiresAt) || Date.parse(quote.expiresAt) <= now()) conflict();
      rfqItem(order, quote.orderItemId);
      verifyTotal(order);
      if (repository.decide(quote.id, quote.orderItemId, 'REJECTED') !== 1) conflict();
      log(actor, order, 'QUOTATION_REJECTED');
      const saved = quotation(order, quote.id);
      const reread = owned(actor, order.id);
      if (saved.status !== 'REJECTED' || reread.status !== 'WAITING_QUOTE') throw new Error('Rejection reread mismatch');
      verifyTotal(reread);
      return saved;
    }),
    accept: (auth, params, body, query) => onOrder(auth, 'STUDENT', params, query, (actor, order) => {
      const { quotationId } = bodyFields(body, ['quotationId']);
      if (!isProcurementInteger(quotationId)) invalid('quotationId');
      const quote = quotation(order, quotationId);
      const instant = now();
      verifyVendor(order);
      if (quote.status !== 'OFFERED' ||
          !isValidUtcTimestamp(quote.expiresAt) || Date.parse(quote.expiresAt) <= instant) conflict();
      const item = rfqItem(order, quote.orderItemId);
      if (!isProcurementInteger(quote.unitPrice, 0)) throw new Error('Invalid persisted quotation price');
      const subtotal = checkedAmount(BigInt(quote.unitPrice) * BigInt(item.qty) * BigInt(item.rentalDays ?? 1));
      verifyTotal(order);
      if (repository.decide(quote.id, item.id, 'ACCEPTED') !== 1 ||
          repository.price(order.id, item.id, quote.unitPrice, subtotal) !== 1) conflict();
      log(actor, order, 'QUOTATION_ACCEPTED');

      const lines = snapshots.items(order.id).map(mapStudentOrderItem);
      const priced = lines.find(row => row.id === item.id);
      if (priced?.unitPrice !== quote.unitPrice || priced.subtotal !== subtotal) throw new Error('Price reread mismatch');
      const total = financials(order);
      const complete = total !== null;
      if (complete) advance(actor, order, 'PENDING', total, new Date(instant).toISOString());
      const result = detail(actor, order.id);
      const savedItem = result.items.find(row => row.id === item.id);
      if (quotation(order, quote.id).status !== 'ACCEPTED' || savedItem?.subtotal !== subtotal ||
          savedItem.unitPrice !== quote.unitPrice || result.totalIdr !== (complete ? total : null) ||
          result.status !== (complete ? 'PENDING' : 'WAITING_QUOTE')) throw new Error('Acceptance reread mismatch');
      return result;
    }),
  };
}
