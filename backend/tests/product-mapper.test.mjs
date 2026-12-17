import test from 'node:test';
import assert from 'node:assert/strict';

import {
  mapCategory,
  mapPublicVendor,
  mapPriceTier,
  mapProductSummary,
  mapProductDetail,
} from '../utils/product-mapper.mjs';

function product(overrides = {}) {
  return {
    id: 1,
    name: 'Seminar Kit',
    description: 'Demo product',
    categoryId: 2,
    categoryName: 'Merchandise',
    vendorId: 3,
    vendorName: 'Demo Vendor',
    verificationStatus: 'VERIFIED',
    transactionType: 'PURCHASE',
    mechanism: 'TIERED',
    unit: 'pcs',
    minOrder: 10,
    startingPrice: 25000,
    stock: 500,
    rentalPriceUnit: null,
    ...overrides,
  };
}

const tier = {
  minQty: 10,
  maxQty: 49,
  unitPrice: 25000,
};

test('summary returns exact public DTO', () => {
  assert.deepEqual(mapProductSummary(product()), {
    id: 1,
    name: 'Seminar Kit',
    category: {
      id: 2,
      name: 'Merchandise',
    },
    vendor: {
      id: 3,
      name: 'Demo Vendor',
      verificationStatus: 'VERIFIED',
    },
    transactionType: 'PURCHASE',
    mechanism: 'TIERED',
    unit: 'pcs',
    minOrder: 10,
    startingPrice: 25000,
    stock: 500,
    rentalPriceUnit: null,
  });
});

test('summary omits unexpected internal fields', () => {
  const row = product({
    internalNote: 'fixture',
    passwordHash: 'fixture',
    token_hash: 'fixture',
    userId: 99,
    ownerEmail: 'demo@example.com',
  });

  assert.deepEqual(
    mapProductSummary(row),
    mapProductSummary(product())
  );
});

test('rental maps capacity and DAY', () => {
  const dto = mapProductSummary(product({
    transactionType: 'RENTAL',
    stock: 3,
    rentalPriceUnit: 'DAY',
  }));

  assert.equal(dto.stock, 3);
  assert.equal(dto.rentalPriceUnit, 'DAY');
});

test('service maps null stock and nullable price', () => {
  const dto = mapProductSummary(product({
    transactionType: 'SERVICE',
    mechanism: 'RFQ',
    stock: null,
    startingPrice: null,
  }));

  assert.equal(dto.stock, null);
  assert.equal(dto.startingPrice, null);
});

test('zero stock and zero price are preserved', () => {
  const dto = mapProductSummary(product({
    stock: 0,
    startingPrice: 0,
  }));

  assert.equal(dto.stock, 0);
  assert.equal(dto.startingPrice, 0);
});

test('invalid product enum values fail closed', () => {
  for (const overrides of [
    { transactionType: null },
    { mechanism: 'FIXED' },
    { verificationStatus: 'PENDING' },
  ]) {
    assert.throws(
      () => mapProductSummary(product(overrides)),
      TypeError
    );
  }
});

test('invalid type and stock combinations fail closed', () => {
  for (const overrides of [
    { stock: null },
    { stock: -1 },
    { transactionType: 'SERVICE' },
    { rentalPriceUnit: 'DAY' },
    { transactionType: 'RENTAL' },
    {
      transactionType: 'RENTAL',
      rentalPriceUnit: 'HOUR',
    },
  ]) {
    assert.throws(
      () => mapProductSummary(product(overrides)),
      TypeError
    );
  }
});

test('invalid numeric and text values are not coerced', () => {
  for (const overrides of [
    { id: '1' },
    { vendorId: 0 },
    { categoryId: 1.5 },
    { startingPrice: -1 },
    { startingPrice: Number.MAX_SAFE_INTEGER + 1 },
    { minOrder: 0 },
    { stock: 1.5 },
    { name: null },
    { unit: undefined },
  ]) {
    assert.throws(
      () => mapProductSummary(product(overrides)),
      TypeError
    );
  }
});

test('detail includes description and mapped tiers only', () => {
  assert.deepEqual(
    mapProductDetail(product(), [
      { ...tier, tierId: 2 },
    ]),
    {
      ...mapProductSummary(product()),
      description: 'Demo product',
      priceTiers: [tier],
    }
  );
});

test('detail preserves null description and empty tiers', () => {
  const dto = mapProductDetail(
    product({ description: null }),
    []
  );

  assert.equal(dto.description, null);
  assert.deepEqual(dto.priceTiers, []);
});

test('RFQ detail hides stray legacy tier rows', () => {
  assert.deepEqual(
    mapProductDetail(
      product({ mechanism: 'RFQ' }),
      [tier]
    ).priceTiers,
    []
  );
});

test('tier validates bounds and preserves unlimited maximum and zero price', () => {
  const row = {
    minQty: 100,
    maxQty: null,
    unitPrice: 0,
  };

  assert.deepEqual(mapPriceTier(row), row);

  for (const overrides of [
    { minQty: 0 },
    { maxQty: 9 },
    { unitPrice: -1 },
    { unitPrice: '25000' },
  ]) {
    assert.throws(
      () => mapPriceTier({ ...tier, ...overrides }),
      TypeError
    );
  }
});

test('category accepts null-prototype repository row and omits extra fields', () => {
  const expected = {
    id: 2,
    name: 'Merchandise',
    description: null,
  };

  assert.deepEqual(
    mapCategory(
      Object.assign(
        Object.create(null),
        expected,
        { internalNote: 'fixture' }
      )
    ),
    expected
  );
});

test('public vendor exposes only public store fields', () => {
  const expected = {
    id: 3,
    name: 'Demo Vendor',
    address: null,
    description: 'Demo store',
    verificationStatus: 'VERIFIED',
  };

  assert.deepEqual(
    mapPublicVendor({
      ...expected,
      userId: 1,
      email: 'demo@example.com',
      bukti_supplier: 'fixture',
      verified_by: 4,
    }),
    expected
  );

  assert.throws(
    () => mapPublicVendor({
      ...expected,
      verificationStatus: 'SUSPENDED',
    }),
    TypeError
  );
});

test('invalid rows and tier containers are rejected', () => {
  for (const mapper of [
    mapCategory,
    mapPublicVendor,
    mapPriceTier,
    mapProductSummary,
  ]) {
    for (const row of [
      null,
      undefined,
      [],
      'invalid',
    ]) {
      assert.throws(
        () => mapper(row),
        TypeError
      );
    }
  }

  assert.throws(
    () => mapProductDetail(product(), null),
    TypeError
  );
});

test('public vendor never exposes a stored private address', () => {
  const vendor = {
    id: 3,
    name: 'Demo Vendor',
    address: 'Private demo address',
    description: 'Demo store',
    verificationStatus: 'VERIFIED',
  };

  assert.deepEqual(mapPublicVendor(vendor), {
    id: 3,
    name: 'Demo Vendor',
    address: null,
    description: 'Demo store',
    verificationStatus: 'VERIFIED',
  });

  assert.equal(vendor.address, 'Private demo address');
});
