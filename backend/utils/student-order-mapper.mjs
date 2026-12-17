import { isValidUtcTimestamp } from '../repositories/utc-timestamp.mjs';
import { isCalendarDate, isProcurementInteger } from './procurement-validation.mjs';

const STATUSES = ['PENDING', 'WAITING_QUOTE', 'CONFIRMED', 'PROCESSING', 'COMPLETED', 'REJECTED', 'CANCELLED'];
const amount = value => value === null || isProcurementInteger(value, 0);

export function mapStudentOrder(row) {
  if (![row.id, row.listId, row.vendorId].every(value => isProcurementInteger(value)) ||
      !STATUSES.includes(row.status) || typeof row.code !== 'string' ||
      !amount(row.totalIdr) || !isValidUtcTimestamp(row.createdAt) ||
      (row.neededDate !== null && !isCalendarDate(row.neededDate))) throw new TypeError('Invalid order row');
  const { id, listId, vendorId, code, status, totalIdr, neededDate, createdAt } = row;
  return { id, listId, vendorId, code, status, totalIdr, pricingComplete: totalIdr !== null, neededDate, createdAt };
}

export function mapStudentOrderItem(row) {
  const { id, productId, productName, unit, mechanism, transactionType, qty, customSpecification,
    unitPrice, subtotal, rentalStartDate, rentalEndDate, rentalDays, rentalPriceUnit, serviceScheduledAt, stockState } = row;
  if (![id, productId, qty].every(value => isProcurementInteger(value)) ||
      !amount(unitPrice) || !amount(subtotal) || typeof productName !== 'string' || typeof unit !== 'string' ||
      !['TIERED', 'RFQ'].includes(mechanism) || ![null, 'PURCHASE', 'RENTAL', 'SERVICE'].includes(transactionType) ||
      (customSpecification !== null && typeof customSpecification !== 'string') ||
      (rentalStartDate === null) !== (rentalEndDate === null) ||
      (rentalStartDate !== null && (!isCalendarDate(rentalStartDate) || !isCalendarDate(rentalEndDate) || rentalEndDate <= rentalStartDate)) ||
      (rentalDays !== null && !isProcurementInteger(rentalDays)) || ![null, 'DAY'].includes(rentalPriceUnit) ||
      (serviceScheduledAt !== null && !isValidUtcTimestamp(serviceScheduledAt)) ||
      ![null, 'NOT_APPLIED', 'DEDUCTED', 'RESTORED'].includes(stockState)) throw new TypeError('Invalid order snapshot');
  return { id, productId, productName, unit, mechanism, transactionType, qty, customSpecification,
    unitPrice, subtotal, rentalStartDate, rentalEndDate, rentalDays, rentalPriceUnit, serviceScheduledAt, stockState };
}

export function mapStudentOrderEvent({ id, status, changedAt }) {
  if (!isProcurementInteger(id) || !STATUSES.includes(status) || !isValidUtcTimestamp(changedAt)) {
    throw new TypeError('Invalid order history');
  }
  return { id, status, changedAt };
}
