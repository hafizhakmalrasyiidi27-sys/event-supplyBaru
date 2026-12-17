import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';

import { createApp } from '../app.mjs';

import {
  createMarketplaceService,
} from '../services/marketplace.service.mjs';

import {
  createMarketplaceController,
} from '../controllers/marketplace.controller.mjs';

import {
  createMarketplaceRouter,
} from '../routes/marketplace.routes.mjs';

// All records are fictional test fixtures.

function product(id, overrides = {}) {
  return {
    id,
    name: `Demo Product ${id}`,
    description: 'Demo product description',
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

const purchaseTiers = [
  { minQty: 10, maxQty: 49, unitPrice: 25000 },
  { minQty: 50, maxQty: 99, unitPrice: 22000 },
  { minQty: 100, maxQty: null, unitPrice: 20000 },
];

function createRepositories() {
  const rows = [
    product(1, {
      ownerEmail: 'demo@example.com',
      internalNote: 'fixture-only',
    }),

    product(2, {
      transactionType: 'RENTAL',
      rentalPriceUnit: 'DAY',
      minOrder: 1,
      stock: 10,
    }),

    product(3, {
      transactionType: 'SERVICE',
      minOrder: 1,
      stock: null,
    }),

    product(4, {
      mechanism: 'RFQ',
    }),

    product(5, {
      transactionType: 'RENTAL',
      mechanism: 'RFQ',
      rentalPriceUnit: 'DAY',
      minOrder: 1,
      stock: 10,
    }),

    product(6, {
      transactionType: 'SERVICE',
      mechanism: 'RFQ',
      stock: null,
      minOrder: 1,
    }),

    product(7),
    product(8),
    product(9),
    product(10, { stock: 0 }),
    product(11),
  ];

  const tierMap = new Map([
    [1, purchaseTiers],

    [2, [
      {
        minQty: 1,
        maxQty: null,
        unitPrice: 100000,
      },
    ]],

    [3, [
      {
        minQty: 1,
        maxQty: null,
        unitPrice: 150000,
      },
    ]],

    // Stray legacy tiers on RFQ.
    [4, purchaseTiers],

    // Product 7 has no price tier.
    [7, []],

    // Product 8 has overlapping tiers.
    [8, [
      {
        minQty: 10,
        maxQty: null,
        unitPrice: 25000,
      },
      {
        minQty: 50,
        maxQty: 99,
        unitPrice: 22000,
      },
    ]],

    // Product 9 can produce integer overflow.
    [9, [
      {
        minQty: 10,
        maxQty: null,
        unitPrice: Number.MAX_SAFE_INTEGER,
      },
    ]],

    // Product 10 has a valid zero price.
    [10, [
      {
        minQty: 10,
        maxQty: null,
        unitPrice: 0,
      },
    ]],

    // Product 11 contains invalid internal data.
    [11, [
      {
        minQty: 10,
        maxQty: null,
        unitPrice: -1,
      },
    ]],
  ]);

  const calls = [];
  let snapshotActive = false;

  function requireSnapshot() {
    assert.equal(snapshotActive, true);
  }

  const products = {
    listPublic(query) {
      calls.push(['listPublic', query]);

      let filtered = rows.slice();

      for (const field of [
        'categoryId',
        'vendorId',
        'transactionType',
        'mechanism',
      ]) {
        if (query[field] !== undefined) {
          filtered = filtered.filter(
            row => row[field] === query[field]
          );
        }
      }

      if (query.search !== undefined) {
        const search = query.search.toLowerCase();

        filtered = filtered.filter(row =>
          row.name.toLowerCase().includes(search)
        );
      }

      return {
        rows: filtered.slice(
          query.offset,
          query.offset + query.limit
        ),
        totalItems: filtered.length,
      };
    },

    findPublicById(id) {
      requireSnapshot();

      calls.push(['findPublicById', id]);

      return rows.find(row => row.id === id) ?? null;
    },

    listPriceTiers(id) {
      requireSnapshot();

      calls.push(['listPriceTiers', id]);

      return tierMap.get(id) ?? [];
    },

    findMatchingPriceTiers(id, qty) {
      requireSnapshot();

      calls.push(['findMatchingPriceTiers', id, qty]);

      return (tierMap.get(id) ?? []).filter(tier =>
        qty >= tier.minQty &&
        (tier.maxQty === null || qty <= tier.maxQty)
      );
    },
  };

  const categories = {
    listPublic() {
      calls.push(['listCategories']);

      return [{
        id: 2,
        name: 'Merchandise',
        description: null,
        internalNote: 'fixture-only',
      }];
    },
  };

  const vendors = {
    findPublicById(id) {
      calls.push(['findVendor', id]);

      if (id !== 3) return null;

      return {
        id: 3,
        name: 'Demo Vendor',
        address: 'Private demo address',
        description: 'Demo store',
        verificationStatus: 'VERIFIED',
        ownerEmail: 'demo@example.com',
        bukti_supplier: 'fixture-only',
      };
    },
  };

  function withReadSnapshot(callback) {
    assert.equal(snapshotActive, false);

    snapshotActive = true;

    try {
      return callback();
    } finally {
      snapshotActive = false;
    }
  }

  return {
    products,
    categories,
    vendors,
    withReadSnapshot,
    calls,
  };
}

async function start(t) {
  const repositories = createRepositories();

  const marketplaceService = createMarketplaceService({
    ...repositories,
    clock: () => new Date('2026-12-16T17:00:00Z'),
  });

  const marketplaceController =
    createMarketplaceController({
      marketplaceService,
    });

  const marketplaceRouter =
    createMarketplaceRouter({
      marketplaceController,
    });

  const db = {
    prepare(sql) {
      assert.equal(sql, 'SELECT 1');

      return {
        get: () => ({ '1': 1 }),
      };
    },
  };

  const app = createApp({
    db,
    marketplaceRouter,
  });

  const server = app.listen(0, '127.0.0.1');

  t.after(async () => {
    if (!server.listening) return;

    const closed = new Promise((resolve, reject) => {
      server.close(error => {
        if (error) reject(error);
        else resolve();
      });
    });

    server.closeAllConnections();

    await closed;
  });

  await once(server, 'listening');

  const base =
    `http://127.0.0.1:${server.address().port}`;

  async function request(path) {
    const response = await fetch(`${base}${path}`, {
      signal: AbortSignal.timeout(5000),
    });

    assert.equal(
      response.headers.get('cache-control'),
      'no-store'
    );

    return {
      status: response.status,
      body: await response.json(),
    };
  }

  return {
    request,
    calls: repositories.calls,
  };
}

function success(result) {
  assert.equal(result.status, 200);
  assert.equal(result.body.success, true);

  return result.body.data;
}

function error(result, status, code) {
  assert.equal(result.status, status);
  assert.equal(result.body.success, false);
  assert.equal(result.body.code, code);
}

function validation(result, field) {
  error(result, 400, 'VALIDATION_ERROR');

  assert.ok(
    result.body.errors.some(item =>
      item.field === field
    )
  );
}

function estimatePath(id, qty, dates = '') {
  return `/api/products/${id}/price-estimate?qty=${qty}${dates}`;
}

const rentalDates =
  '&rentalStartDate=2026-12-20&rentalEndDate=2026-12-23';

// 01
test('public categories and vendor expose only approved fields', async t => {
  const { request } = await start(t);

  assert.deepEqual(
    success(await request('/api/categories')),
    [{
      id: 2,
      name: 'Merchandise',
      description: null,
    }]
  );

  assert.deepEqual(
    success(await request('/api/vendors/3')),
    {
      id: 3,
      name: 'Demo Vendor',
      address: null,
      description: 'Demo store',
      verificationStatus: 'VERIFIED',
    }
  );
});

// 02
test('catalog filters and pagination flow through actual service', async t => {
  const { request } = await start(t);

  const data = success(await request(
    '/api/products?transactionType=RENTAL&page=1&limit=1'
  ));

  assert.equal(data.items.length, 1);
  assert.equal(data.items[0].transactionType, 'RENTAL');

  assert.deepEqual(data.pagination, {
    page: 1,
    limit: 1,
    totalItems: 2,
    totalPages: 2,
  });

  const empty = success(await request(
    '/api/products?transactionType=RENTAL&page=3&limit=1'
  ));

  assert.deepEqual(empty.items, []);
  assert.equal(empty.pagination.totalItems, 2);
});

// 03
test('product detail and price tiers use public DTOs', async t => {
  const { request } = await start(t);

  const detail = success(
    await request('/api/products/1')
  );

  assert.equal(detail.id, 1);
  assert.equal(detail.category.id, 2);
  assert.equal(detail.vendor.id, 3);
  assert.equal(detail.description, 'Demo product description');

  assert.equal(Object.hasOwn(detail, 'ownerEmail'), false);
  assert.equal(Object.hasOwn(detail, 'internalNote'), false);

  assert.deepEqual(detail.priceTiers, purchaseTiers);

  assert.deepEqual(
    success(await request('/api/products/1/price-tiers')),
    purchaseTiers
  );
});

// 04
test('purchase estimates use whole-quantity tier prices', async t => {
  const { request } = await start(t);

  for (const [qty, unitPrice] of [
    [10, 25000],
    [49, 25000],
    [50, 22000],
    [75, 22000],
    [100, 20000],
  ]) {
    const data = success(
      await request(estimatePath(1, qty))
    );

    assert.deepEqual(data, {
      productId: 1,
      transactionType: 'PURCHASE',
      mechanism: 'TIERED',
      quantity: qty,
      unitPrice,
      subtotal: qty * unitPrice,
      rentalDays: null,
      isEstimate: true,
      requiresQuotation: false,
    });
  }
});

// 05
test('rental estimates multiply quantity price and calendar days', async t => {
  const { request } = await start(t);

  const data = success(
    await request(estimatePath(2, 3, rentalDates))
  );

  assert.equal(data.transactionType, 'RENTAL');
  assert.equal(data.rentalDays, 3);
  assert.equal(data.unitPrice, 100000);
  assert.equal(data.subtotal, 900000);
});

// 06
test('service estimates do not require physical stock', async t => {
  const { request } = await start(t);

  const detail = success(
    await request('/api/products/3')
  );

  assert.equal(detail.stock, null);
  assert.equal(detail.rentalPriceUnit, null);

  const data = success(
    await request(estimatePath(3, 2))
  );

  assert.equal(data.subtotal, 300000);
  assert.equal(data.rentalDays, null);
});

// 07
test('all RFQ types return quotation requirement without final price', async t => {
  const { request, calls } = await start(t);

  for (const [id, qty, dates, days] of [
    [4, 10, '', null],
    [5, 2, rentalDates, 3],
    [6, 2, '', null],
  ]) {
    const data = success(
      await request(estimatePath(id, qty, dates))
    );

    assert.equal(data.requiresQuotation, true);
    assert.equal(data.unitPrice, null);
    assert.equal(data.subtotal, null);
    assert.equal(data.rentalDays, days);
  }

  assert.deepEqual(
    success(await request('/api/products/4/price-tiers')),
    []
  );

  assert.deepEqual(
    success(await request('/api/products/4')).priceTiers,
    []
  );

  assert.equal(
    calls.some(call =>
      call[0] === 'findMatchingPriceTiers' ||
      call[0] === 'listPriceTiers'
    ),
    false
  );
});

// 08
test('minimum order errors stop pricing lookup', async t => {
  const { request, calls } = await start(t);

  validation(
    await request(estimatePath(1, 9)),
    'qty'
  );

  validation(
    await request(estimatePath(4, 9)),
    'qty'
  );

  assert.equal(
    calls.some(call =>
      call[0] === 'findMatchingPriceTiers'
    ),
    false
  );
});

// 09
test('transaction-specific rental validation reaches HTTP response', async t => {
  const { request } = await start(t);

  validation(
    await request(estimatePath(2, 2)),
    'rentalStartDate'
  );

  validation(
    await request(estimatePath(2, 2,
      '&rentalStartDate=2026-12-16' +
      '&rentalEndDate=2026-12-20'
    )),
    'rentalStartDate'
  );

  validation(
    await request(estimatePath(2, 2,
      '&rentalStartDate=2026-12-20' +
      '&rentalEndDate=2026-12-20'
    )),
    'rentalEndDate'
  );

  validation(
    await request(estimatePath(1, 10, rentalDates)),
    'rentalStartDate'
  );
});

// 10
test('invalid request syntax never reaches repositories', async t => {
  const { request, calls } = await start(t);

  validation(
    await request('/api/products?limit=101'),
    'limit'
  );

  validation(
    await request('/api/products?sort=unknown'),
    'sort'
  );

  validation(
    await request('/api/products?page=1&page=2'),
    'page'
  );

  validation(
    await request('/api/products/01'),
    'id'
  );

  validation(
    await request('/api/products/1/price-estimate?qty=1e2'),
    'qty'
  );

  assert.deepEqual(calls, []);
});

// 11
test('unavailable public products return identical safe errors', async t => {
  const { request, calls } = await start(t);

  for (const path of [
    '/api/products/999',
    '/api/products/999/price-tiers',
    '/api/products/999/price-estimate?qty=1',
  ]) {
    const result = await request(path);

    error(result, 404, 'PRODUCT_NOT_FOUND');

    assert.deepEqual(result.body, {
      success: false,
      message: 'Product not found',
      code: 'PRODUCT_NOT_FOUND',
    });
  }

  assert.equal(
    calls.some(call =>
      call[0] === 'listPriceTiers' ||
      call[0] === 'findMatchingPriceTiers'
    ),
    false
  );
});

// 12
test('unavailable public vendor returns 404', async t => {
  const { request } = await start(t);

  error(
    await request('/api/vendors/999'),
    404,
    'VENDOR_NOT_FOUND'
  );
});

// 13
test('missing and conflicting tiers have distinct error codes', async t => {
  const { request } = await start(t);

  error(
    await request(estimatePath(7, 75)),
    409,
    'PRICE_TIER_NOT_FOUND'
  );

  error(
    await request(estimatePath(8, 75)),
    409,
    'PRICE_TIER_CONFLICT'
  );
});

// 14
test('overflow is rejected and valid zero pricing is preserved', async t => {
  const { request } = await start(t);

  validation(
    await request(estimatePath(9, 10)),
    'qty'
  );

  const data = success(
    await request(estimatePath(10, 100))
  );

  assert.equal(data.unitPrice, 0);
  assert.equal(data.subtotal, 0);
  assert.equal(data.isEstimate, true);
});

// 15
test('invalid repository data produces generic server error', async t => {
  const { request } = await start(t);

  const result = await request(
    estimatePath(11, 75)
  );

  assert.equal(result.status, 500);

  assert.deepEqual(result.body, {
    success: false,
    message: 'Internal server error',
    code: 'INTERNAL_SERVER_ERROR',
  });
});
