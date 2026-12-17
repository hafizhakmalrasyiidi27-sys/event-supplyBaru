import assert from 'node:assert/strict';
import test from 'node:test';
import { createProductManagementRepository } from '../repositories/product-management.mjs';
import { mapManagedProductSummary } from '../utils/product-management-mapper.mjs';
import {
  hasCompletePricing, tierStartingPrice, validatePriceTierReplacement, validateProductList, validateProductWrite,
} from '../utils/product-management-validation.mjs';
import { buy, complete, expectError, id, setup } from './vendor-product-fixture.mjs';

test('v1 lookups use actual owner and category rows without inventing management capabilities', t => {
  const { db, actor } = setup(t);
  const vendor = actor('lookup', 'PENDING');
  const repository = createProductManagementRepository(db, { persistenceApproved: true });
  assert.equal(repository.managed, null);
  assert.deepEqual({ ...repository.findStoreByUserId(vendor.auth.userId) }, { id: vendor.vendorId, verificationStatus: 'PENDING' });
  assert.equal(repository.findStoreByUserId(999), null);
  assert.equal(repository.categoryExists(2), true);
  assert.equal(repository.categoryExists(999), false);
});

test('v1 endpoints fail closed even if an operator enables the persistence flag', t => {
  const { service, actor, count } = setup(t, { serviceOptions: { persistenceApproved: true, publicationApproved: true } });
  const vendor = actor('v1');
  for (const operation of [
    () => service.listOwnProducts(vendor.auth),
    () => service.getOwnProduct(vendor.auth, id(1)),
    () => service.createProductDraft(vendor.auth, buy),
    () => service.updateOwnProduct(vendor.auth, id(1), { name: 'Fixture edit' }),
    () => service.replaceOwnPriceTiers(vendor.auth, id(1), complete),
    () => service.updateOwnPublication(vendor.auth, id(1), { isPublished: true }),
  ]) expectError(operation, 503, 'INTERNAL_SERVER_ERROR');
  assert.equal(count('products'), 0);
  assert.equal(count('activity_logs'), 0);
  expectError(() => service.listOwnProducts(null), 401, 'UNAUTHORIZED');
  assert.throws(() => mapManagedProductSummary({ id: 1 }), TypeError);
});

test('creation accepts safe initial inventory and rejects ownership, immutable and reserved fields', () => {
  assert.equal(validateProductWrite({ ...buy, stock: Number.MAX_SAFE_INTEGER }, { create: true }).data.stock, Number.MAX_SAFE_INTEGER);
  for (const stock of [null, -1, 2.5, '1', Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(validateProductWrite({ ...buy, stock }, { create: true }).errors[0].field, 'stock');
  }
  assert.equal(validateProductWrite({ ...buy, transactionType: 'SERVICE', stock: 0 }, { create: true }).errors[0].field, 'stock');
  for (const field of ['vendorId', 'id', 'moderationStatus', 'isPublished', 'startingPrice', 'rentalPriceUnit', 'priceTiers']) {
    assert.deepEqual(validateProductWrite({ ...buy, [field]: 1 }, { create: true }).errors,
      [{ field: 'body', message: 'Unsupported field' }]);
  }
  for (const patch of [{}, { transactionType: 'RENTAL' }, { unit: 'unit' }, Object.create({ name: 'inherited' })]) {
    assert.equal(validateProductWrite(patch).data, null);
  }
});

test('query rejects unknown, repeated and unsafe filters and normalizes literal text', () => {
  for (const query of [{ page: ['1', '2'] }, { page: '01' }, { page: '10001' }, { limit: '101' },
    { vendorId: '1' }, { categoryId: '9007199254740992' }, { search: ' ' }, { isPublished: true }]) {
    assert.equal(validateProductList(query).data, null);
  }
  assert.deepEqual(validateProductList({ search: '  x%_  ', isPublished: 'false' }).data,
    { page: 1, limit: 20, search: 'x%_', isPublished: false });
});

test('tier ranges are inclusive, safe, canonical and capped, including the safe-integer boundary', () => {
  const open = { minQty: 10, maxQty: null, unitPrice: 0 };
  for (const priceTiers of [[open, { ...open, minQty: 11 }], [{ ...open, minQty: 9 }],
    [{ ...open, maxQty: 9 }], [{ ...open, maxQty: undefined }], [{ ...open, unitPrice: '1' }],
    [{ ...open, minQty: Number.MAX_SAFE_INTEGER + 1 }], Array(51).fill(open), [null],
    [{ ...open, extra: true }], Array(1)]) {
    assert.equal(validatePriceTierReplacement({ priceTiers }, 10).data, null);
  }
  const max = Number.MAX_SAFE_INTEGER;
  const high = { minQty: max, maxQty: null, unitPrice: 2 };
  const low = { minQty: 10, maxQty: max - 1, unitPrice: 3 };
  const { data } = validatePriceTierReplacement({ priceTiers: [high, low] }, 10);
  assert.deepEqual(data.priceTiers, [low, high]);
  assert.equal(hasCompletePricing(data.priceTiers, 10), true);
  assert.equal(hasCompletePricing([low], 10), false);
  assert.equal(hasCompletePricing([low, { ...high, minQty: max - 1 }], 10), false);
  assert.equal(tierStartingPrice(data.priceTiers), 2);
  assert.equal(tierStartingPrice([]), null);
});
