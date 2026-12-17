import { isValidUtcTimestamp } from '../repositories/utc-timestamp.mjs';
import {
  isPriceTier, isProductInteger, MODERATION_STATES, PRICING_MECHANISMS, PRODUCT_TYPES,
} from './product-management-validation.mjs';

const STORE_STATES = ['PENDING', 'REJECTED', 'SUSPENDED', 'VERIFIED'];
const ACCOUNT_STATES = ['ACTIVE', 'SUSPENDED'];

export function mapManagedProductSummary(row, pricingValid = false) {
  if (!row || ![row.id, row.categoryId, row.vendorId, row.minOrder].every(value => isProductInteger(value)) ||
      ![row.name, row.categoryName, row.vendorName, row.unit].every(value => typeof value === 'string') ||
      ![null, ...PRODUCT_TYPES].includes(row.transactionType) ||
      !PRICING_MECHANISMS.includes(row.mechanism) ||
      !MODERATION_STATES.includes(row.moderationStatus) ||
      !STORE_STATES.includes(row.verificationStatus) || !ACCOUNT_STATES.includes(row.accountStatus) ||
      !['ADMIN', 'STUDENT', 'VENDOR'].includes(row.ownerRole) || ![0, 1].includes(row.isActive) ||
      (row.isActive === 1 && row.moderationStatus !== 'UNLOCKED') ||
      (row.startingPrice !== null && !isProductInteger(row.startingPrice, 0)) ||
      (row.stock !== null && !isProductInteger(row.stock, 0)) ||
      (row.transactionType === 'SERVICE' && row.stock !== null) ||
      (['PURCHASE', 'RENTAL'].includes(row.transactionType) && row.stock === null) ||
      row.rentalPriceUnit !== (row.transactionType === 'RENTAL' ? 'DAY' : null) ||
      !isValidUtcTimestamp(row.updatedAt)) {
    throw new TypeError('Invalid managed product row');
  }

  const isPublished = row.isActive === 1;
  return {
    id: row.id,
    name: row.name,
    category: { id: row.categoryId, name: row.categoryName },
    vendor: { id: row.vendorId, name: row.vendorName, verificationStatus: row.verificationStatus, accountStatus: row.accountStatus },
    transactionType: row.transactionType,
    mechanism: row.mechanism,
    unit: row.unit,
    minOrder: row.minOrder,
    startingPrice: row.startingPrice,
    stock: row.stock,
    rentalPriceUnit: row.rentalPriceUnit,
    isPublished,
    moderationStatus: row.moderationStatus,
    isPubliclyVisible: pricingValid && isPublished && row.moderationStatus === 'UNLOCKED' &&
      row.verificationStatus === 'VERIFIED' && row.accountStatus === 'ACTIVE' &&
      row.ownerRole === 'VENDOR' && row.transactionType !== null,
    updatedAt: row.updatedAt,
  };
}

export function mapManagedProductDetail(row, tiers, pricingValid = false) {
  const summary = mapManagedProductSummary(row, pricingValid);
  if (row.description !== null && typeof row.description !== 'string') throw new TypeError('Invalid product description');
  if (!Array.isArray(tiers) || !tiers.every(isPriceTier)) throw new TypeError('Invalid product pricing rows');
  return {
    ...summary,
    description: row.description,
    priceTiers: row.mechanism === 'RFQ' ? [] : tiers.map(({ minQty, maxQty, unitPrice }) => ({ minQty, maxQty, unitPrice })),
  };
}
