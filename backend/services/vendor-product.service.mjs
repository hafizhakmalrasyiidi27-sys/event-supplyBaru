import { createTransactionRunner, isImmediateTransactionActive } from '../database/transaction.mjs';
import { createProductsRepository } from '../repositories/products.mjs';
import { createProductManagementRepository } from '../repositories/product-management.mjs';
import { AppError } from '../utils/app-error.mjs';
import { mapManagedProductDetail, mapManagedProductSummary } from '../utils/product-management-mapper.mjs';
import {
  hasCompletePricing, isProductInteger, isStoredProductPricingValid, tierStartingPrice, validatePriceTierReplacement,
  validateProductEmptyQuery, validateProductList, validateProductPublication, validateProductTarget,
  validateProductWrite,
} from '../utils/product-management-validation.mjs';
import { createRentalCapacityAdapter } from './rental-capacity-adapter.mjs';
import { createTransactionalAuthorization } from './transactional-authorization.mjs';

const CONFLICTS = {
  STORE_NOT_VERIFIED: 'Store must be verified to publish',
  STORE_SUSPENDED: 'Store is suspended',
  PRODUCT_UNPUBLISH_REQUIRED: 'Unpublish the product first',
  PRODUCT_MODERATION_LOCKED: 'Product is restricted by moderation',
  PRODUCT_TYPE_RECONCILIATION_REQUIRED: 'Product transaction type requires reconciliation',
  PRODUCT_NOT_TIERED: 'Product does not use tiered pricing',
  PRODUCT_PRICING_INCOMPLETE: 'Product pricing is incomplete',
  PRODUCT_DATA_REPAIR_REQUIRED: 'Stored product pricing requires repair',
  RENTAL_CAPACITY_STALE: 'Rental capacity changed since it was reviewed',
  RENTAL_CAPACITY_CONFLICT: 'Capacity conflicts with binding reservations',
  PURCHASE_STOCK_STALE: 'Purchase stock changed since it was reviewed',
};

function conflict(code) {
  throw new AppError({ status: 409, publicCode: code, publicMessage: CONFLICTS[code] });
}

function validated({ data, errors }) {
  if (errors.length === 0) return data;
  const error = new AppError({ status: 400, publicCode: 'VALIDATION_ERROR', publicMessage: 'Validation failed' });
  error.errors = errors;
  throw error;
}

function invalid(field, message) {
  validated({ errors: [{ field, message }] });
}

function missing(code, publicMessage) {
  throw new AppError({ status: 404, publicCode: code, publicMessage });
}

function unavailable() {
  throw new AppError({ status: 503 });
}

function equalTiers(left, right) {
  return left.length === right.length && left.every((tier, index) =>
    tier.minQty === right[index].minQty && tier.maxQty === right[index].maxQty && tier.unitPrice === right[index].unitPrice);
}

function editable(store, row) {
  if (store.verificationStatus === 'SUSPENDED') conflict('STORE_SUSPENDED');
  if (!row) return;
  if (row.transactionType === null) conflict('PRODUCT_TYPE_RECONCILIATION_REQUIRED');
  if (row.isActive === 1 && store.verificationStatus !== 'VERIFIED') conflict('PRODUCT_UNPUBLISH_REQUIRED');
}

export function createVendorProductService({
  db, now = Date.now, persistenceApproved = false, publicationApproved = false,
  rentalInventoryApproved = false, createInventoryRepository,
} = {}) {
  const authorize = createTransactionalAuthorization({ db, now });
  const transaction = createTransactionRunner(db);
  const { findStoreByUserId, categoryExists, managed } = createProductManagementRepository(db, { persistenceApproved });
  const changeCapacity = managed && rentalInventoryApproved === true
    ? createRentalCapacityAdapter(db, createInventoryRepository) : null;
  const inventory = changeCapacity ? createInventoryRepository(db, { assertWriteTransaction() {
    if (!isImmediateTransactionActive(db)) throw new Error('Stock changes require an immediate transaction');
  } }) : null;
  const publicProducts = managed && db.prepare('PRAGMA user_version').get().user_version === 3
    ? createProductsRepository(db) : null;

  function asVendor(auth, operation) {
    try {
      return transaction(() => {
        const { userId } = authorize(auth, 'VENDOR');
        if (!managed) unavailable();
        const store = findStoreByUserId(userId);
        if (!store) missing('VENDOR_PROFILE_NOT_FOUND', 'Vendor profile not found');
        if (!isProductInteger(store.id) || !['PENDING', 'REJECTED', 'SUSPENDED', 'VERIFIED'].includes(store.verificationStatus)) {
          throw new Error('Invalid product store');
        }
        return operation(store, userId);
      });
    } catch (error) {
      if (error instanceof AppError) throw error;
      if (error?.code === 'ERR_SQLITE_ERROR' && (error.errcode & 255) === 5) unavailable();
      throw new AppError();
    }
  }

  function timestamp() {
    const value = now();
    if (!isProductInteger(value, 0)) throw new Error('Invalid product clock');
    return new Date(value).toISOString().replace(/\.\d{3}Z$/, 'Z');
  }

  function read(store, id) {
    const row = managed.findOwnedById(store.id, id);
    if (!row) missing('PRODUCT_NOT_FOUND', 'Product not found');
    return row;
  }

  function detail(store, row, allowNoContent = false) {
    const tiers = managed.listOwnedTiers(store.id, row.id);
    if (!isStoredProductPricingValid(row, tiers)) {
      if (allowNoContent) return null;
      conflict('PRODUCT_DATA_REPAIR_REQUIRED');
    }
    return mapManagedProductDetail(row, tiers, publicProducts ? publicProducts.findPublicById(row.id) !== null : true);
  }

  function finish(store, userId, id, action, previous, expected, expectedTiers, allowNoContent = false) {
    managed.recordActivity(userId, id, action);
    const row = managed.findOwnedById(store.id, id);
    if (!row || (previous && ['transactionType', 'unit', 'moderationStatus'].some(key => row[key] !== previous[key])) ||
        Object.entries(expected).some(([key, value]) => row[key] !== value)) throw new Error('Product reread mismatch');
    const saved = detail(store, row, allowNoContent);
    if (expectedTiers && !equalTiers(saved.priceTiers, expectedTiers)) throw new Error('Tier reread mismatch');
    return saved;
  }

  function requireCategory(id) {
    if (!categoryExists(id)) invalid('categoryId', 'Category does not exist');
  }

  function listOwnProducts(auth, query = {}) {
    return asVendor(auth, store => {
      const filters = validated(validateProductList(query));
      const { rows, totalItems } = managed.listOwned(store.id, filters);
      const { page, limit } = filters;
      const items = rows.map(row => {
        if (row.startingPrice !== null && !isProductInteger(row.startingPrice, 0)) conflict('PRODUCT_DATA_REPAIR_REQUIRED');
        const valid = publicProducts ? publicProducts.findPublicById(row.id) !== null :
          row.isActive === 1 && isStoredProductPricingValid(row, managed.listOwnedTiers(store.id, row.id));
        return mapManagedProductSummary(row, valid);
      });
      return { items, pagination: { page, limit, totalItems, totalPages: Math.ceil(totalItems / limit) } };
    });
  }

  function getOwnProduct(auth, params, query = {}) {
    return asVendor(auth, store => {
      const { id } = validated(validateProductTarget(params, query));
      return detail(store, read(store, id));
    });
  }

  function createProductDraft(auth, body, query = {}) {
    return asVendor(auth, (store, userId) => {
      validated(validateProductEmptyQuery(query));
      const data = validated(validateProductWrite(body, { create: true }));
      editable(store);
      requireCategory(data.categoryId);
      const updatedAt = timestamp();
      const id = managed.insertDraft(store.id, data, updatedAt);
      const { name, categoryId, minOrder, mechanism, transactionType, unit } = data;
      return finish(store, userId, id, 'VENDOR_PRODUCT_CREATED', null, {
        name, categoryId, minOrder, mechanism, transactionType, unit, updatedAt,
        description: data.description ?? null, moderationStatus: 'UNLOCKED', isActive: 0,
        stock: transactionType === 'SERVICE' ? null : (data.stock ?? 0),
        startingPrice: data.rfqStartingPrice ?? null,
      }, []);
    });
  }

  function updateOwnProduct(auth, params, body, query = {}) {
    return asVendor(auth, (store, userId) => {
      const { id } = validated(validateProductTarget(params, query));
      const { stock, expectedCapacity, rfqStartingPrice, ...fields } = validated(validateProductWrite(body));
      const row = read(store, id);
      editable(store, row);
      if (stock !== undefined && row.transactionType !== 'RENTAL') invalid('stock', 'Only rental capacity can be edited here');
      if (stock !== undefined) {
        if (!changeCapacity) unavailable();
        if (expectedCapacity !== row.stock) conflict('RENTAL_CAPACITY_STALE');
      }
      const mechanism = fields.mechanism ?? row.mechanism;
      const switching = mechanism !== row.mechanism;
      if (switching && row.isActive === 1) conflict('PRODUCT_UNPUBLISH_REQUIRED');
      if (rfqStartingPrice !== undefined && mechanism !== 'RFQ') invalid('rfqStartingPrice', 'Only RFQ accepts a starting price hint');
      if (fields.categoryId !== undefined) requireCategory(fields.categoryId);

      const existing = managed.listOwnedTiers(store.id, id);
      if (row.isActive === 1 && !isStoredProductPricingValid(row, existing)) conflict('PRODUCT_UNPUBLISH_REQUIRED');
      const nextTiers = switching ? [] : existing;
      const minOrder = fields.minOrder ?? row.minOrder;
      if (fields.minOrder !== undefined && nextTiers.some(tier => tier.minQty < minOrder)) {
        invalid('minOrder', 'Minimum order exceeds a stored tier minimum');
      }
      if (mechanism === 'TIERED' && row.isActive === 1 &&
          (!hasCompletePricing(nextTiers, minOrder) || row.startingPrice !== tierStartingPrice(nextTiers))) {
        conflict('PRODUCT_PRICING_INCOMPLETE');
      }
      if (switching || rfqStartingPrice !== undefined) fields.startingPrice = rfqStartingPrice ?? null;
      const changes = Object.fromEntries(Object.entries(fields).filter(([key, value]) => {
        if (key === 'name') return value !== row.name.trim();
        if (key === 'description') return value !== (row.description?.trim() || null);
        return value !== row[key];
      }));
      const capacityChanged = stock !== undefined && stock !== row.stock;
      if (!capacityChanged && Object.keys(changes).length === 0) return detail(store, row);

      const updatedAt = timestamp();
      if (capacityChanged) {
        const result = changeCapacity({ vendorId: store.id, productId: id, expectedCapacity, newCapacity: stock, now: Date.parse(updatedAt) });
        if (result === 'STALE_CAPACITY') conflict('RENTAL_CAPACITY_STALE');
        if (result === 'RESERVATION_CONFLICT') conflict('RENTAL_CAPACITY_CONFLICT');
        if (publicProducts && Object.keys(changes).length === 0) {
          return finish(store, userId, id, 'VENDOR_PRODUCT_UPDATED', row, { stock, isActive: row.isActive }, nextTiers);
        }
      }
      managed.updateOwned(store.id, id, changes, updatedAt);
      if (switching) managed.replaceTiers(store.id, id, []);
      return finish(store, userId, id, 'VENDOR_PRODUCT_UPDATED', row,
        { ...changes, updatedAt, stock: stock ?? row.stock, isActive: row.isActive }, nextTiers);
    });
  }

  function replaceOwnPriceTiers(auth, params, body, query = {}) {
    return asVendor(auth, (store, userId) => {
      const { id } = validated(validateProductTarget(params, query));
      validated(validatePriceTierReplacement(body));
      const row = read(store, id);
      editable(store, row);
      if (row.mechanism !== 'TIERED') conflict('PRODUCT_NOT_TIERED');
      const { priceTiers } = validated(validatePriceTierReplacement(body, row.minOrder));
      if (row.isActive === 1 && !hasCompletePricing(priceTiers, row.minOrder)) conflict('PRODUCT_PRICING_INCOMPLETE');

      const existing = managed.listOwnedTiers(store.id, id);
      if (row.isActive === 1 && !isStoredProductPricingValid(row, existing)) conflict('PRODUCT_UNPUBLISH_REQUIRED');
      const startingPrice = tierStartingPrice(priceTiers);
      const changed = !equalTiers(existing, priceTiers);
      if (changed && row.isActive === 1 && publicProducts) conflict('PRODUCT_UNPUBLISH_REQUIRED');
      if (!changed && startingPrice === row.startingPrice) return detail(store, row);
      if (changed) managed.replaceTiers(store.id, id, priceTiers);
      const updatedAt = timestamp();
      managed.updateOwned(store.id, id, { startingPrice }, updatedAt);
      return finish(store, userId, id, 'VENDOR_PRODUCT_PRICE_TIERS_REPLACED', row,
        { startingPrice, updatedAt, isActive: row.isActive }, priceTiers);
    });
  }

  function updateOwnPublication(auth, params, body, query = {}) {
    return asVendor(auth, (store, userId) => {
      const { id } = validated(validateProductTarget(params, query));
      const { isPublished } = validated(validateProductPublication(body));
      const row = read(store, id);
      if (isPublished) {
        if (row.moderationStatus !== 'UNLOCKED') conflict('PRODUCT_MODERATION_LOCKED');
        if (store.verificationStatus !== 'VERIFIED') conflict('STORE_NOT_VERIFIED');
        if (row.transactionType === null) conflict('PRODUCT_TYPE_RECONCILIATION_REQUIRED');
        const tiers = managed.listOwnedTiers(store.id, id);
        if (!isStoredProductPricingValid(row, tiers) || (row.mechanism === 'TIERED' &&
            !hasCompletePricing(tiers, row.minOrder))) conflict('PRODUCT_PRICING_INCOMPLETE');
        requireCategory(row.categoryId);
        if (publicationApproved !== true || (row.transactionType === 'RENTAL' && !changeCapacity)) unavailable();
      }
      const isActive = Number(isPublished);
      if (row.isActive === isActive) return detail(store, row, !isPublished);
      const updatedAt = timestamp();
      managed.updateOwned(store.id, id, { isActive }, updatedAt);
      const saved = finish(store, userId, id, isPublished ? 'VENDOR_PRODUCT_PUBLISHED' : 'VENDOR_PRODUCT_UNPUBLISHED',
        row, { isActive, updatedAt }, undefined, !isPublished);
      if (isPublished && publicProducts && !publicProducts.findPublicById(id)) conflict('PRODUCT_PRICING_INCOMPLETE');
      return saved;
    });
  }

  function adjustOwnStock(auth, params, body, query = {}) {
    return asVendor(auth, (store, userId) => {
      if (!inventory) unavailable();
      const { id } = validated(validateProductTarget(params, query));
      if (!body || Object.getPrototypeOf(body) !== Object.prototype ||
          Object.keys(body).length !== 2 || !isProductInteger(body.expectedStock, 0) ||
          !isProductInteger(body.stock, 0)) invalid('stock', 'Expected stock and stock must be nonnegative safe integers');
      const row = read(store, id);
      editable(store, row);
      if (store.verificationStatus !== 'VERIFIED') conflict('STORE_NOT_VERIFIED');
      if (row.transactionType !== 'PURCHASE') invalid('stock', 'Only PURCHASE products can adjust stock');
      const result = inventory.adjustPurchaseStock({ vendorId: store.id, productId: id,
        expectedStock: body.expectedStock, stock: body.stock });
      if (result.outcome === 'CONFLICT' && result.changes === 0) conflict('PURCHASE_STOCK_STALE');
      if (result.outcome === 'UNCHANGED' && result.changes === 0) return detail(store, row);
      if (result.outcome !== 'UPDATED' || result.changes !== 1) throw new Error('Unexpected stock outcome');
      return finish(store, userId, id, 'VENDOR_PRODUCT_STOCK_UPDATED', row, { stock: body.stock });
    });
  }

  return { listOwnProducts, getOwnProduct, createProductDraft, updateOwnProduct, replaceOwnPriceTiers,
    updateOwnPublication, adjustOwnStock };
}
