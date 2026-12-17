import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createMarketplaceService,
} from '../services/marketplace.service.mjs';

import {
  AppError,
} from '../utils/app-error.mjs';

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

const tiers = [
  { minQty: 10, maxQty: 49, unitPrice: 25000 },
  { minQty: 50, maxQty: 99, unitPrice: 22000 },
  { minQty: 100, maxQty: null, unitPrice: 20000 },
];

function fixture(options = {}) {
  const row = Object.hasOwn(options, 'row')
    ? options.row
    : product();

  const configuredTiers = options.tiers ?? tiers;

  const calls = {
    list: [],
    product: [],
    tiers: [],
    matching: [],
    vendor: [],
    snapshots: 0,
  };

  const dependencies = {
    products: {
      listPublic(query) {
        calls.list.push(query);

        return options.listResult ?? {
          rows: row === null ? [] : [row],
          totalItems: row === null ? 0 : 1,
        };
      },

      findPublicById(id) {
        calls.product.push(id);
        return id === row?.id ? row : null;
      },

      listPriceTiers(id) {
        calls.tiers.push(id);
        return configuredTiers;
      },

      findMatchingPriceTiers(id, quantity) {
        calls.matching.push({ id, quantity });

        return configuredTiers.filter(tier =>
          tier.minQty <= quantity &&
          (tier.maxQty === null || tier.maxQty >= quantity)
        );
      },
    },

    categories: {
      listPublic() {
        return [
          {
            id: 2,
            name: 'Merchandise',
            description: null,
          },
        ];
      },
    },

    vendors: {
      findPublicById(id) {
        calls.vendor.push(id);

        if (id !== 3) return null;

        return {
          id: 3,
          name: 'Demo Vendor',
          address: null,
          description: 'Demo store',
          verificationStatus: 'VERIFIED',
          internalNote: 'fixture',
        };
      },
    },

    withReadSnapshot(callback) {
      calls.snapshots += 1;
      return callback();
    },

    clock: () => new Date('2026-12-16T17:00:00Z'),
  };

  if (options.matchingOverride) {
    dependencies.products.findMatchingPriceTiers =
      options.matchingOverride;
  }

  return {
    service: createMarketplaceService(dependencies),
    dependencies,
    calls,
  };
}

function expectError(callback, status, code) {
  assert.throws(callback, error => {
    assert.ok(error instanceof AppError);
    assert.equal(error.status, status);
    assert.equal(error.publicCode, code);
    return true;
  });
}

test('categories return public DTO array', () => {
  const { service } = fixture();

  assert.deepEqual(service.listCategories(), [
    {
      id: 2,
      name: 'Merchandise',
      description: null,
    },
  ]);
});

test('catalog returns items and pagination', () => {
  const { service } = fixture();

  const result = service.listProducts({
    page: 1,
    limit: 20,
    sort: 'newest',
  });

  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].id, 1);

  assert.deepEqual(result.pagination, {
    page: 1,
    limit: 20,
    totalItems: 1,
    totalPages: 1,
  });
});

test('catalog forwards filters and calculates offset', () => {
  const { service, calls } = fixture({
    listResult: {
      rows: [],
      totalItems: 30,
    },
  });

  const result = service.listProducts({
    search: 'kit',
    categoryId: 2,
    vendorId: 3,
    transactionType: 'PURCHASE',
    mechanism: 'TIERED',
    sort: 'price_asc',
    page: 3,
    limit: 20,
  });

  assert.deepEqual(calls.list[0], {
    search: 'kit',
    categoryId: 2,
    vendorId: 3,
    transactionType: 'PURCHASE',
    mechanism: 'TIERED',
    sort: 'price_asc',
    limit: 20,
    offset: 40,
  });

  assert.deepEqual(result.items, []);
  assert.equal(result.pagination.totalPages, 2);
});

test('empty catalog has zero total pages', () => {
  const { service } = fixture({ row: null });

  const result = service.listProducts({
    page: 1,
    limit: 20,
    sort: 'newest',
  });

  assert.deepEqual(result.items, []);
  assert.equal(result.pagination.totalItems, 0);
  assert.equal(result.pagination.totalPages, 0);
});

test('invalid pagination data is rejected', () => {
  for (const listResult of [
    { rows: [], totalItems: -1 },
    { rows: [], totalItems: 1 },
    { rows: [], totalItems: '0' },
  ]) {
    const { service } = fixture({ listResult });

    assert.throws(
      () => service.listProducts({
        page: 1,
        limit: 20,
      }),
      TypeError
    );
  }
});

test('product detail returns mapped tiers in one snapshot', () => {
  const { service, calls } = fixture();

  const result = service.getProduct(1);

  assert.equal(result.description, 'Demo product');
  assert.deepEqual(result.priceTiers, tiers);
  assert.equal(calls.snapshots, 1);
  assert.deepEqual(calls.tiers, [1]);
});

test('all missing or hidden product paths return 404', () => {
  const { service, calls } = fixture({ row: null });

  for (const callback of [
    () => service.getProduct(1),
    () => service.getPriceTiers(1),
    () => service.estimatePrice(1, { qty: 75 }),
  ]) {
    expectError(callback, 404, 'PRODUCT_NOT_FOUND');
  }

  assert.equal(calls.tiers.length, 0);
  assert.equal(calls.matching.length, 0);
});

test('tier endpoint returns public tiers', () => {
  const { service, calls } = fixture();

  assert.deepEqual(service.getPriceTiers(1), tiers);
  assert.equal(calls.snapshots, 1);
});

test('RFQ detail and tier endpoint skip legacy tier rows', () => {
  const { service, calls } = fixture({
    row: product({ mechanism: 'RFQ' }),
  });

  assert.deepEqual(service.getProduct(1).priceTiers, []);
  assert.deepEqual(service.getPriceTiers(1), []);
  assert.equal(calls.tiers.length, 0);
});

test('vendor response exposes public fields only', () => {
  const { service } = fixture();

  assert.deepEqual(service.getVendor(3), {
    id: 3,
    name: 'Demo Vendor',
    address: null,
    description: 'Demo store',
    verificationStatus: 'VERIFIED',
  });
});

test('missing or hidden vendor returns 404', () => {
  const { service } = fixture();

  expectError(
    () => service.getVendor(999),
    404,
    'VENDOR_NOT_FOUND'
  );
});

test('purchase uses whole-quantity tier pricing', () => {
  const { service, calls } = fixture();

  const result = service.estimatePrice(1, {
    qty: 75,
  });

  assert.deepEqual(result, {
    data: {
      productId: 1,
      transactionType: 'PURCHASE',
      mechanism: 'TIERED',
      quantity: 75,
      unitPrice: 22000,
      subtotal: 1650000,
      rentalDays: null,
      isEstimate: true,
      requiresQuotation: false,
    },
    errors: [],
  });

  assert.equal(calls.snapshots, 1);

  assert.deepEqual(calls.matching, [
    { id: 1, quantity: 75 },
  ]);
});

test('tier boundaries include lower and upper limits', () => {
  const { service } = fixture();

  for (const [qty, unitPrice] of [
    [10, 25000],
    [49, 25000],
    [50, 22000],
    [99, 22000],
    [100, 20000],
    [1000, 20000],
  ]) {
    const result = service.estimatePrice(1, { qty });

    assert.equal(result.data.unitPrice, unitPrice);
    assert.equal(result.data.subtotal, qty * unitPrice);
  }
});

test('below MOQ returns validation errors before tier lookup', () => {
  const { service, calls } = fixture();

  const result = service.estimatePrice(1, { qty: 9 });

  assert.equal(result.data, null);
  assert.equal(result.errors[0].field, 'qty');
  assert.equal(calls.matching.length, 0);
});

test('rental multiplies quantity daily price and duration', () => {
  const { service } = fixture({
    row: product({
      transactionType: 'RENTAL',
      rentalPriceUnit: 'DAY',
      minOrder: 1,
      stock: 10,
    }),
    tiers: [
      { minQty: 1, maxQty: null, unitPrice: 100000 },
    ],
  });

  const result = service.estimatePrice(1, {
    qty: 3,
    rentalStartDate: '2026-12-20',
    rentalEndDate: '2026-12-23',
  });

  assert.equal(result.data.rentalDays, 3);
  assert.equal(result.data.subtotal, 900000);
  assert.equal(result.data.requiresQuotation, false);
});

test('invalid rental interval returns field validation errors', () => {
  const { service, calls } = fixture({
    row: product({
      transactionType: 'RENTAL',
      rentalPriceUnit: 'DAY',
    }),
  });

  const result = service.estimatePrice(1, {
    qty: 10,
    rentalStartDate: '2026-12-16',
    rentalEndDate: '2026-12-18',
  });

  assert.equal(result.data, null);
  assert.equal(result.errors[0].field, 'rentalStartDate');
  assert.equal(calls.matching.length, 0);
});

test('service supports tiered pricing without stock', () => {
  const { service } = fixture({
    row: product({
      transactionType: 'SERVICE',
      stock: null,
      minOrder: 1,
    }),
    tiers: [
      { minQty: 1, maxQty: null, unitPrice: 150000 },
    ],
  });

  const result = service.estimatePrice(1, { qty: 2 });

  assert.equal(result.data.subtotal, 300000);
  assert.equal(result.data.rentalDays, null);
});

test('RFQ returns no invented unit price or subtotal', () => {
  for (const transactionType of ['PURCHASE', 'SERVICE']) {
    const { service, calls } = fixture({
      row: product({
        transactionType,
        mechanism: 'RFQ',
        stock: transactionType === 'SERVICE' ? null : 500,
      }),
    });

    const result = service.estimatePrice(1, { qty: 10 });

    assert.equal(result.data.unitPrice, null);
    assert.equal(result.data.subtotal, null);
    assert.equal(result.data.requiresQuotation, true);
    assert.equal(calls.matching.length, 0);
  }
});

test('rental RFQ returns duration but no price', () => {
  const { service, calls } = fixture({
    row: product({
      transactionType: 'RENTAL',
      mechanism: 'RFQ',
      rentalPriceUnit: 'DAY',
    }),
  });

  const result = service.estimatePrice(1, {
    qty: 10,
    rentalStartDate: '2026-12-20',
    rentalEndDate: '2026-12-23',
  });

  assert.equal(result.data.rentalDays, 3);
  assert.equal(result.data.unitPrice, null);
  assert.equal(result.data.subtotal, null);
  assert.equal(result.data.requiresQuotation, true);
  assert.equal(calls.matching.length, 0);
});

test('missing tier never falls back to starting price', () => {
  const { service } = fixture({ tiers: [] });

  expectError(
    () => service.estimatePrice(1, { qty: 75 }),
    409,
    'PRICE_TIER_NOT_FOUND'
  );
});

test('overlapping tiers return conflict', () => {
  const { service } = fixture({
    tiers: [
      { minQty: 10, maxQty: null, unitPrice: 25000 },
      { minQty: 50, maxQty: 99, unitPrice: 22000 },
    ],
  });

  expectError(
    () => service.estimatePrice(1, { qty: 75 }),
    409,
    'PRICE_TIER_CONFLICT'
  );
});

test('zero price is valid even above listed stock', () => {
  const { service } = fixture({
    row: product({ stock: 0 }),
    tiers: [
      { minQty: 10, maxQty: null, unitPrice: 0 },
    ],
  });

  const result = service.estimatePrice(1, {
    qty: Number.MAX_SAFE_INTEGER,
  });

  assert.equal(result.data.unitPrice, 0);
  assert.equal(result.data.subtotal, 0);
});

test('safe integer boundary is preserved and overflow rejected', () => {
  const { service } = fixture({
    tiers: [
      { minQty: 10, maxQty: null, unitPrice: 1 },
    ],
  });

  assert.equal(
    service.estimatePrice(1, {
      qty: Number.MAX_SAFE_INTEGER,
    }).data.subtotal,
    Number.MAX_SAFE_INTEGER
  );

  const expensive = fixture({
    tiers: [
      {
        minQty: 10,
        maxQty: null,
        unitPrice: Number.MAX_SAFE_INTEGER,
      },
    ],
  });

  const result = expensive.service.estimatePrice(1, {
    qty: 10,
  });

  assert.equal(result.data, null);
  assert.equal(result.errors[0].field, 'qty');
});

test('unexpected or malformed repository tiers fail closed', () => {
  for (const tier of [
    { minQty: 100, maxQty: null, unitPrice: 20000 },
    { minQty: 10, maxQty: null, unitPrice: -1 },
  ]) {
    const { service } = fixture({
      matchingOverride: () => [tier],
    });

    assert.throws(
      () => service.estimatePrice(1, { qty: 75 }),
      TypeError
    );
  }
});

test('repository failures propagate to error middleware', () => {
  const { service } = fixture({
    matchingOverride() {
      throw new Error('Internal fixture failure');
    },
  });

  assert.throws(
    () => service.estimatePrice(1, { qty: 75 }),
    /Internal fixture failure/
  );
});

test('service requires a read snapshot dependency', () => {
  const { dependencies } = fixture();

  assert.throws(
    () => createMarketplaceService({
      ...dependencies,
      withReadSnapshot: undefined,
    }),
    TypeError
  );
});