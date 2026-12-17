import { createTransactionRunner } from '../database/transaction.mjs';
import { createProductsRepository } from '../repositories/products.mjs';
import { createProductManagementRepository } from '../repositories/product-management.mjs';
import { AppError } from '../utils/app-error.mjs';
import { mapManagedProductDetail, mapManagedProductSummary } from '../utils/product-management-mapper.mjs';
import {
  isProductInteger, isStoredProductPricingValid, MODERATION_STATES, validateAdminProductList,
  validateProductModeration, validateProductTarget,
} from '../utils/product-management-validation.mjs';
import { createTransactionalAuthorization } from './transactional-authorization.mjs';

function publicError(status, publicCode, publicMessage) {
  return new AppError({ status, publicCode, publicMessage });
}

function validated({ data, errors }) {
  if (errors.length === 0) return data;
  const error = publicError(400, 'VALIDATION_ERROR', 'Validation failed');
  error.errors = errors;
  throw error;
}

function repairRequired() {
  return publicError(409, 'PRODUCT_DATA_REPAIR_REQUIRED', 'Stored product data requires repair');
}

export function createAdminProductService({
  db, now = Date.now, persistenceApproved = false, moderationApproved = false,
} = {}) {
  const authorize = createTransactionalAuthorization({ db, now });
  const transact = createTransactionRunner(db);
  const { managed } = createProductManagementRepository(db, { persistenceApproved });
  const publicProducts = managed && db.prepare('PRAGMA user_version').get().user_version === 3
    ? createProductsRepository(db) : null;

  function asAdmin(auth, operation) {
    try {
      return transact(() => {
        const actor = authorize(auth, 'ADMIN');
        if (!managed) throw new AppError({ status: 503 });
        return operation(actor.userId);
      });
    } catch (error) {
      if (error instanceof AppError) throw error;
      if (error?.code === 'ERR_SQLITE_ERROR' && (error.errcode & 255) === 5) throw new AppError({ status: 503 });
      throw new AppError();
    }
  }

  function find(id) {
    const row = managed.findForAdminById(id);
    if (!row) throw publicError(404, 'PRODUCT_NOT_FOUND', 'Product not found');
    return row;
  }

  function detail(row, allowNoContent = false) {
    const tiers = managed.listTiersForAdmin(row.id);
    if (isStoredProductPricingValid(row, tiers)) {
      try {
        return mapManagedProductDetail(row, tiers, publicProducts ? publicProducts.findPublicById(row.id) !== null : true);
      } catch (error) {
        if (!(error instanceof TypeError)) throw error;
      }
    }
    if (allowNoContent) return null;
    throw repairRequired();
  }

  function listProducts(auth, query = {}) {
    return asAdmin(auth, () => {
      const filters = validated(validateAdminProductList(query));
      const { rows, totalItems } = managed.listForAdmin(filters);
      const { page, limit } = filters;
      const items = rows.map(row => {
        const valid = publicProducts ? publicProducts.findPublicById(row.id) !== null :
          row.isActive === 1 && isStoredProductPricingValid(row, managed.listTiersForAdmin(row.id));
        try {
          return mapManagedProductSummary(row, valid);
        } catch (error) {
          if (!(error instanceof TypeError)) throw error;
          throw repairRequired();
        }
      });
      return { items, pagination: { page, limit, totalItems, totalPages: Math.ceil(totalItems / limit) } };
    });
  }

  function getProductDetail(auth, params, query = {}) {
    return asAdmin(auth, () => {
      const { id } = validated(validateProductTarget(params, query));
      return detail(find(id));
    });
  }

  function updateProductModeration(auth, params, body, query = {}) {
    return asAdmin(auth, actorId => {
      const { id } = validated(validateProductTarget(params, query));
      const { locked } = validated(validateProductModeration(body));
      if (moderationApproved !== true) throw new AppError({ status: 503 });
      const row = find(id);
      if (!isProductInteger(row.vendorId) || !isProductInteger(row.ownerUserId) ||
          !MODERATION_STATES.includes(row.moderationStatus)) throw new AppError();
      if (!locked && row.transactionType === null) {
        throw publicError(409, 'PRODUCT_TYPE_RECONCILIATION_REQUIRED', 'Product transaction type requires reconciliation');
      }
      const moderationStatus = locked ? 'LOCKED' : 'UNLOCKED';
      if (row.moderationStatus === moderationStatus && (!locked || row.isActive === 0)) return detail(row, true);

      const time = now();
      if (!isProductInteger(time, 0)) throw new AppError();
      const updatedAt = new Date(time).toISOString().replace(/\.\d{3}Z$/, 'Z');
      managed.updateModeration(id, row.vendorId, locked, updatedAt);
      managed.recordModeration(actorId, row.ownerUserId, id,
        locked ? 'PRODUCT_MODERATION_LOCKED' : 'PRODUCT_MODERATION_UNLOCKED');
      const saved = managed.findForAdminById(id);
      const expected = { ...row, updatedAt, moderationStatus, isActive: 0 };
      if (!saved || Object.entries(expected).some(([key, value]) => saved[key] !== value)) throw new AppError();
      return detail(saved, true);
    });
  }

  return { listProducts, getProductDetail, updateProductModeration };
}
