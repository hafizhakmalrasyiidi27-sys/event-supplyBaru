import { randomUUID } from 'node:crypto';
import { types } from 'node:util';
import { createTransactionRunner, isImmediateTransactionActive } from '../database/transaction.mjs';
import { createProcurementRepository } from '../repositories/procurement.mjs';
import { createStudentOrdersRepository } from '../repositories/student-orders.mjs';
import { isValidUtcTimestamp } from '../repositories/utc-timestamp.mjs';
import { AppError } from '../utils/app-error.mjs';
import { requireManagementValidation } from '../utils/management-validation.mjs';
import {
  isCalendarDate, isProcurementInteger, validateProcurementItemBody, validateProcurementListBody,
  validateCheckoutBody, validateProcurementParams, validateProcurementQuery, validateStudentOrderParams,
} from '../utils/procurement-validation.mjs';
import { mapStudentOrder, mapStudentOrderEvent, mapStudentOrderItem } from '../utils/student-order-mapper.mjs';
import { createTransactionalAuthorization } from './transactional-authorization.mjs';

function fail(status, publicCode, publicMessage) {
  throw new AppError({ status, publicCode, publicMessage });
}

function invalid(field, message) {
  requireManagementValidation({ errors: [{ field, message }] }, 'body');
}

function safeAmount(value) {
  return value === null || isProcurementInteger(value, 0);
}

function mapList(row) {
  if (!row || !isProcurementInteger(row.id) || !['DRAFT', 'SUBMITTED'].includes(row.status) ||
      ![row.organization, row.location].every(value => value === null || typeof value === 'string') ||
      (row.eventDate !== null && !isCalendarDate(row.eventDate)) ||
      typeof row.eventName !== 'string' || !safeAmount(row.budgetIdr)) throw new TypeError('Invalid procurement list');
  const { id, eventName, organization, eventDate, location, budgetIdr, status } = row;
  return { id, eventName, organization, eventDate, location, budgetIdr, status };
}

function mapItem(row) {
  if (!row || ![row.id, row.productId, row.qty].every(value => isProcurementInteger(value)) ||
      !safeAmount(row.estimatedUnitPrice) ||
      (row.customSpecification !== null && typeof row.customSpecification !== 'string') ||
      (row.rentalStartDate === null) !== (row.rentalEndDate === null) ||
      (row.rentalStartDate !== null && (!isCalendarDate(row.rentalStartDate) ||
        !isCalendarDate(row.rentalEndDate) || row.rentalEndDate <= row.rentalStartDate)) ||
      (row.serviceScheduledAt !== null && !isValidUtcTimestamp(row.serviceScheduledAt))) throw new TypeError('Invalid procurement item');
  const { id, productId, qty, customSpecification, rentalStartDate, rentalEndDate, serviceScheduledAt, estimatedUnitPrice } = row;
  return { id, productId, qty, customSpecification, rentalStartDate, rentalEndDate, serviceScheduledAt, estimatedUnitPrice };
}

function confirm(saved, expected, map) {
  if (!saved || Object.entries(expected).some(([key, value]) => saved[key] !== value)) {
    throw new Error('Procurement reread mismatch');
  }
  return map(saved);
}

function createEstimator({ db, now, marketplaceApproved, createProductsRepository, createMarketplaceService }) {
  if (marketplaceApproved !== true ||
      [createProductsRepository, createMarketplaceService].some(factory =>
        typeof factory !== 'function' || types.isAsyncFunction(factory))) return null;
  const products = createProductsRepository(db);
  if (types.isPromise(products)) Promise.prototype.then.call(products, undefined, () => {});
  if ([products?.findPublicById, products?.findMatchingPriceTiers].some(method =>
    typeof method !== 'function' || types.isAsyncFunction(method))) return null;
  const service = createMarketplaceService({
    products, clock: () => new Date(now()),
    withReadSnapshot(read) {
      if (!isImmediateTransactionActive(db)) throw new Error('Catalog read outside procurement transaction');
      return read();
    },
  });
  if (types.isPromise(service)) Promise.prototype.then.call(service, undefined, () => {});
  return typeof service?.estimatePrice === 'function' && !types.isAsyncFunction(service.estimatePrice) ? { service, products } : null;
}

export function createProcurementService({
  db, now = Date.now, marketplaceApproved = false, createProductsRepository, createMarketplaceService,
} = {}) {
  const authorize = createTransactionalAuthorization({ db, now });
  const transaction = createTransactionRunner(db);
  const repository = createProcurementRepository(db);
  const orders = createStudentOrdersRepository(db);
  const marketplace = createEstimator({ db, now, marketplaceApproved, createProductsRepository, createMarketplaceService });

  function asStudent(auth, operation) {
    try {
      return transaction(() => operation(authorize(auth, 'STUDENT').userId));
    } catch (error) {
      if (error instanceof AppError) throw error;
      if (error?.code === 'ERR_SQLITE_ERROR' && (error.errcode & 255) === 5) throw new AppError({ status: 503 });
      throw new AppError();
    }
  }

  function owned(userId, listId) {
    const row = repository.findOwned(userId, listId);
    if (!row) fail(404, 'PROCUREMENT_LIST_NOT_FOUND', 'Procurement list not found');
    return row;
  }

  function editable(userId, listId) {
    const row = owned(userId, listId);
    if (row.status !== 'DRAFT' || row.hasOrders !== 0) fail(409, 'PROCUREMENT_LIST_NOT_EDITABLE', 'Procurement list is not editable');
    return row;
  }

  function existingItem(listId, itemId) {
    const row = repository.findItem(listId, itemId);
    if (!row) fail(404, 'PROCUREMENT_ITEM_NOT_FOUND', 'Procurement item not found');
    return row;
  }

  function estimate(row, supplied) {
    if (!marketplace) throw new AppError({ status: 503 });
    const query = { qty: row.qty };
    if (row.rentalStartDate !== null) query.rentalStartDate = row.rentalStartDate;
    if (row.rentalEndDate !== null) query.rentalEndDate = row.rentalEndDate;
    const result = marketplace.service.estimatePrice(row.productId, query);
    if (types.isPromise(result)) Promise.prototype.then.call(result, undefined, () => {});
    const data = requireManagementValidation(result, 'body');
    if (!data || data.productId !== row.productId || data.quantity !== row.qty ||
        !['PURCHASE', 'RENTAL', 'SERVICE'].includes(data.transactionType) ||
        !['TIERED', 'RFQ'].includes(data.mechanism) || data.isEstimate !== true ||
        data.requiresQuotation !== (data.mechanism === 'RFQ') ||
        (data.transactionType === 'RENTAL' ? !isProcurementInteger(data.rentalDays) : data.rentalDays !== null) ||
        (data.requiresQuotation ? data.unitPrice !== null || data.subtotal !== null :
          !isProcurementInteger(data.unitPrice, 0) || !isProcurementInteger(data.subtotal, 0))) {
      throw new TypeError('Invalid Marketplace estimate');
    }
    if (data.transactionType !== 'RENTAL' &&
        ['rentalStartDate', 'rentalEndDate'].some(key => Object.hasOwn(supplied, key))) {
      invalid('rentalStartDate', 'Rental dates are only allowed for RENTAL');
    }
    if (data.transactionType !== 'SERVICE' && (row.serviceScheduledAt !== null || Object.hasOwn(supplied, 'serviceScheduledAt'))) {
      invalid('serviceScheduledAt', 'Service scheduling is only allowed for SERVICE');
    }
    if (row.serviceScheduledAt !== null && !isValidUtcTimestamp(row.serviceScheduledAt)) {
      invalid('serviceScheduledAt', 'Use a valid UTC timestamp');
    }
    const { productId, transactionType, mechanism, quantity, unitPrice, subtotal, rentalDays, isEstimate, requiresQuotation } = data;
    return { productId, transactionType, mechanism, quantity, unitPrice, subtotal, rentalDays, isEstimate, requiresQuotation };
  }

  function listOwn(auth, query = {}) {
    return asStudent(auth, userId => {
      const { page, limit } = requireManagementValidation(validateProcurementQuery(query, true), 'query');
      const { rows, totalItems } = repository.listOwned(userId, limit, (page - 1) * limit);
      if (!isProcurementInteger(totalItems, 0)) throw new TypeError('Invalid procurement count');
      return { items: rows.map(mapList), pagination: { page, limit, totalItems, totalPages: Math.ceil(totalItems / limit) } };
    });
  }

  function createOwn(auth, body, query = {}) {
    return asStudent(auth, userId => {
      requireManagementValidation(validateProcurementQuery(query), 'query');
      const data = requireManagementValidation(validateProcurementListBody(body, true), 'body');
      const next = { organization: null, eventDate: null, location: null, budgetIdr: null, ...data };
      const listId = repository.insertList(userId, next);
      return confirm(repository.findOwned(userId, listId), { ...next, status: 'DRAFT' }, mapList);
    });
  }

  function target(auth, params, query, operation, item = false) {
    return asStudent(auth, userId => {
      const keys = requireManagementValidation(validateProcurementParams(params, item), 'params');
      requireManagementValidation(validateProcurementQuery(query), 'query');
      return operation(userId, keys);
    });
  }

  function getOwn(auth, params, query = {}) {
    return target(auth, params, query, (userId, { listId }) => ({
      ...mapList(owned(userId, listId)), items: repository.listItems(listId).map(mapItem),
    }));
  }

  function updateOwn(auth, params, body, query = {}) {
    return target(auth, params, query, (userId, { listId }) => {
      const current = editable(userId, listId);
      const data = requireManagementValidation(validateProcurementListBody(body, false), 'body');
      repository.updateList(userId, listId, { ...current, ...data });
      return confirm(repository.findOwned(userId, listId), { ...current, ...data }, mapList);
    });
  }

  function addItem(auth, params, body, query = {}) {
    return target(auth, params, query, (userId, { listId }) => {
      editable(userId, listId);
      const data = requireManagementValidation(validateProcurementItemBody(body, true), 'body');
      const next = { customSpecification: null, rentalStartDate: null, rentalEndDate: null, serviceScheduledAt: null, ...data };
      const price = estimate(next, data);
      requireDistinct(listId, next, price.transactionType);
      const expected = { ...next, estimatedUnitPrice: price.unitPrice };
      const itemId = repository.insertItem(listId, expected);
      return { item: confirm(repository.findItem(listId, itemId), expected, mapItem), estimate: price };
    });
  }

  function changeItem(auth, params, body, query = {}) {
    return target(auth, params, query, (userId, { listId, itemId }) => {
      editable(userId, listId);
      const current = existingItem(listId, itemId);
      const data = requireManagementValidation(validateProcurementItemBody(body, false), 'body');
      const next = { ...current, ...data };
      const price = estimate(next, data);
      requireDistinct(listId, next, price.transactionType, itemId);
      const expected = { ...next, estimatedUnitPrice: price.unitPrice };
      repository.updateItem(listId, itemId, expected);
      return { item: confirm(repository.findItem(listId, itemId), expected, mapItem), estimate: price };
    }, true);
  }

  function removeItem(auth, params, query = {}) {
    return target(auth, params, query, (userId, { listId, itemId }) => {
      editable(userId, listId);
      existingItem(listId, itemId);
      repository.removeItem(listId, itemId);
      if (repository.findItem(listId, itemId) !== null) throw new Error('Procurement item was not removed');
      return null;
    }, true);
  }

  function configuration(row, type) {
    const spec = row.customSpecification?.trim() || null;
    if (type === 'RENTAL') return JSON.stringify([spec, row.rentalStartDate, row.rentalEndDate]);
    if (type === 'SERVICE') return JSON.stringify([spec, row.serviceScheduledAt === null ? null : Date.parse(row.serviceScheduledAt)]);
    return JSON.stringify([spec]);
  }

  function rejectDuplicate() {
    fail(409, 'PROCUREMENT_ITEM_DUPLICATE', 'Update the quantity of the existing item with the same configuration');
  }

  function requireDistinct(listId, row, type, excludeId = null) {
    const key = configuration(row, type);
    if (repository.itemsForProduct(listId, row.productId, excludeId).some(other => configuration(other, type) === key)) {
      rejectDuplicate();
    }
  }

  function prepareSnapshot(row, instant) {
    mapItem(row);
    const price = estimate(row, {});
    const product = marketplace.products.findPublicById(row.productId);
    if (types.isPromise(product)) Promise.prototype.then.call(product, undefined, () => {});
    if (!product || product.id !== row.productId || product.transactionType !== price.transactionType ||
        product.mechanism !== price.mechanism || !isProcurementInteger(product.vendorId) ||
        typeof product.name !== 'string' || typeof product.unit !== 'string' ||
        product.rentalPriceUnit !== (price.transactionType === 'RENTAL' ? 'DAY' : null)) {
      throw new TypeError('Unexpected checkout product');
    }
    if (price.transactionType === 'SERVICE' &&
        (row.serviceScheduledAt === null || Date.parse(row.serviceScheduledAt) < instant)) {
      invalid('serviceScheduledAt', 'A current or future service schedule is required at checkout');
    }
    return { vendorId: product.vendorId, snapshot: {
      productId: row.productId, productName: product.name, unit: product.unit, mechanism: price.mechanism,
      transactionType: price.transactionType, qty: row.qty, customSpecification: row.customSpecification,
      unitPrice: price.unitPrice, subtotal: price.subtotal, rentalStartDate: row.rentalStartDate,
      rentalEndDate: row.rentalEndDate, rentalDays: price.rentalDays, rentalPriceUnit: product.rentalPriceUnit,
      serviceScheduledAt: row.serviceScheduledAt, stockState: price.transactionType === 'PURCHASE' ? 'NOT_APPLIED' : null,
    } };
  }

  function orderDetail(userId, orderId, expected) {
    const order = orders.findOwned(userId, orderId);
    if (!order) {
      if (expected) throw new Error('Checkout order missing on reread');
      fail(404, 'ORDER_NOT_FOUND', 'Order not found');
    }
    const items = orders.items(orderId);
    const history = orders.history(orderId);
    if (expected) {
      confirm(order, expected.order, mapStudentOrder);
      if (items.length !== expected.items.length || history.length !== 1) throw new Error('Checkout relations mismatch');
      for (let index = 0; index < items.length; index++) confirm(items[index], expected.items[index], mapStudentOrderItem);
      confirm(history[0], { actorId: userId, status: order.status, changedAt: order.createdAt }, mapStudentOrderEvent);
    }
    return { ...mapStudentOrder(order), items: items.map(mapStudentOrderItem), history: history.map(mapStudentOrderEvent) };
  }

  function checkout(auth, params, body, query = {}) {
    return target(auth, params, query, (userId, { listId }) => {
      const current = editable(userId, listId);
      requireManagementValidation(validateCheckoutBody(body), 'body');
      const rows = repository.listItems(listId);
      if (rows.length === 0) fail(409, 'PROCUREMENT_LIST_EMPTY', 'Add items before checkout');
      if (!marketplace) throw new AppError({ status: 503 });
      const instant = now();
      if (!isProcurementInteger(instant, 0)) throw new Error('Invalid checkout clock');
      const createdAt = new Date(instant).toISOString();
      const { eventDate: neededDate } = mapList(current);
      const groups = new Map();
      const seen = new Set();
      for (const row of rows) {
        const { vendorId, snapshot } = prepareSnapshot(row, instant);
        const key = JSON.stringify([row.productId, configuration(row, snapshot.transactionType)]);
        if (seen.has(key)) rejectDuplicate();
        seen.add(key);
        if (!groups.has(vendorId)) groups.set(vendorId, []);
        groups.get(vendorId).push(snapshot);
      }
      const saved = [];
      for (const [vendorId, items] of groups) {
        const waiting = items.some(row => row.mechanism === 'RFQ');
        const total = items.reduce((sum, row) => sum + BigInt(row.subtotal ?? 0), 0n);
        if (total > BigInt(Number.MAX_SAFE_INTEGER)) fail(409, 'ORDER_TOTAL_OVERFLOW', 'Order total exceeds the supported range');
        const order = { listId, vendorId, code: randomUUID(), status: waiting ? 'WAITING_QUOTE' : 'PENDING',
          totalIdr: waiting ? null : Number(total), neededDate, createdAt };
        const orderId = orders.insertOrder(order);
        for (const snapshot of items) orders.insertItem(orderId, snapshot);
        orders.insertHistory(orderId, userId, order.status, createdAt);
        saved.push({ orderId, order, items });
      }
      orders.submit(listId, userId);
      const submitted = repository.findOwned(userId, listId);
      confirm(submitted, { ...current, status: 'SUBMITTED', hasOrders: 1 }, mapList);
      if (orders.countForList(listId) !== saved.length) throw new Error('Checkout order count mismatch');
      return { listId, status: 'SUBMITTED', orders: saved.map(row => orderDetail(userId, row.orderId, row)) };
    });
  }

  function listOrders(auth, query = {}) {
    return asStudent(auth, userId => {
      const { page, limit } = requireManagementValidation(validateProcurementQuery(query, true), 'query');
      const { rows, totalItems } = orders.listOwned(userId, limit, (page - 1) * limit);
      if (!isProcurementInteger(totalItems, 0)) throw new TypeError('Invalid order count');
      return { items: rows.map(mapStudentOrder), pagination: { page, limit, totalItems, totalPages: Math.ceil(totalItems / limit) } };
    });
  }

  function getOrder(auth, params, query = {}) {
    return asStudent(auth, userId => {
      const { orderId } = requireManagementValidation(validateStudentOrderParams(params), 'params');
      requireManagementValidation(validateProcurementQuery(query), 'query');
      return orderDetail(userId, orderId);
    });
  }

  return { listOwn, createOwn, getOwn, updateOwn, addItem, changeItem, removeItem, checkout, listOrders, getOrder };
}
