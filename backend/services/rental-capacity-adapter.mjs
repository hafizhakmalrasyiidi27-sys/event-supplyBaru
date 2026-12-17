import { types } from 'node:util';
import { isImmediateTransactionActive } from '../database/transaction.mjs';

const businessDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jakarta',
  year: 'numeric', month: '2-digit', day: '2-digit' });

export function createRentalCapacityAdapter(db, createRepository) {
  if (typeof createRepository !== 'function' || types.isAsyncFunction(createRepository)) return null;
  const assertWriteTransaction = () => {
    if (!isImmediateTransactionActive(db)) throw new Error('Capacity changes require a service transaction');
  };
  const repository = createRepository(db, { assertWriteTransaction });
  if (types.isPromise(repository)) Promise.prototype.then.call(repository, undefined, () => {});
  if (typeof repository?.changeRentalCapacity !== 'function' ||
      types.isAsyncFunction(repository.changeRentalCapacity)) return null;

  return function changeCapacity({ vendorId, productId, expectedCapacity, newCapacity, now }) {
    assertWriteTransaction();
    const result = repository.changeRentalCapacity({
      vendorId, productId, expectedCapacity, newCapacity, asOfDate: businessDate.format(now),
    });
    if (types.isPromise(result)) Promise.prototype.then.call(result, undefined, () => {});
    if (result?.outcome === 'UPDATED' && result.changes === 1) return 'UPDATED';
    if (result?.outcome === 'STALE_OR_UNAVAILABLE' && result.changes === 0) return 'STALE_CAPACITY';
    if (result?.outcome === 'BELOW_BOOKED_PEAK' && result.changes === 0 &&
        typeof result.peakQuantity === 'bigint' && result.peakQuantity > BigInt(newCapacity)) {
      return 'RESERVATION_CONFLICT';
    }
    // Equal values were handled before invoking the repository.
    throw new Error('Unexpected DB-02 capacity outcome');
  };
}
