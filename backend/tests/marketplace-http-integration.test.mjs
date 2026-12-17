import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';

import { createApp } from '../app.mjs';

import {
  createMarketplaceController,
} from '../controllers/marketplace.controller.mjs';

import {
  createMarketplaceRouter,
} from '../routes/marketplace.routes.mjs';

import {
  AppError,
} from '../utils/app-error.mjs';

const category = {
  id: 2,
  name: 'Merchandise',
  description: null,
};

const product = {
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
};

const tiers = [
  { minQty: 10, maxQty: 49, unitPrice: 25000 },
  { minQty: 50, maxQty: 99, unitPrice: 22000 },
];

const vendor = {
  id: 3,
  name: 'Demo Vendor',
  address: null,
  description: 'Demo store',
  verificationStatus: 'VERIFIED',
};

const estimate = {
  productId: 1,
  transactionType: 'PURCHASE',
  mechanism: 'TIERED',
  quantity: 75,
  unitPrice: 22000,
  subtotal: 1650000,
  rentalDays: null,
  isEstimate: true,
  requiresQuotation: false,
};

async function start(t, overrides = {}, {
  mount = true,
} = {}) {
  const calls = [];

  const implementations = {
    listCategories() {
      return [category];
    },

    listProducts(query) {
      return {
        items: [product],
        pagination: {
          page: query.page,
          limit: query.limit,
          totalItems: 1,
          totalPages: 1,
        },
      };
    },

    getProduct() {
      return {
        ...product,
        description: 'Demo product',
        priceTiers: tiers,
      };
    },

    getPriceTiers() {
      return tiers;
    },

    estimatePrice() {
      return {
        data: estimate,
        errors: [],
      };
    },

    getVendor() {
      return vendor;
    },

    ...overrides,
  };

  const marketplaceService = {};

  for (const [name, implementation] of
    Object.entries(implementations)) {
    marketplaceService[name] = (...args) => {
      calls.push([name, ...args]);
      return implementation(...args);
    };
  }

  const controller = createMarketplaceController({
    marketplaceService,
  });

  const marketplaceRouter = createMarketplaceRouter({
    marketplaceController: controller,
  });

  const authRouter = express.Router();

  authRouter.get('/probe', (req, res) => {
    res.json({ auth: 'ok' });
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
    authRouter,
    ...(mount ? { marketplaceRouter } : {}),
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

  async function request(path, options = {}) {
    const response = await fetch(`${base}${path}`, {
      ...options,
      signal: AbortSignal.timeout(5000),
    });

    return {
      status: response.status,
      headers: response.headers,
      body: await response.json(),
    };
  }

  return { request, calls };
}

function assertSuccess(result, message, data) {
  assert.equal(result.status, 200);

  assert.equal(
    result.headers.get('cache-control'),
    'no-store'
  );

  assert.deepEqual(result.body, {
    success: true,
    message,
    data,
  });
}

function assertValidation(result, field) {
  assert.equal(result.status, 400);
  assert.equal(result.body.success, false);
  assert.equal(result.body.message, 'Validation failed');
  assert.equal(result.body.code, 'VALIDATION_ERROR');

  assert.ok(
    result.body.errors.some(error =>
      error.field === field
    )
  );
}

test('GET categories returns success envelope', async t => {
  const { request, calls } = await start(t);

  assertSuccess(
    await request('/api/categories'),
    'Categories retrieved successfully',
    [category]
  );

  assert.deepEqual(calls, [
    ['listCategories'],
  ]);
});

test('GET products applies pagination defaults', async t => {
  const { request, calls } = await start(t);

  assertSuccess(
    await request('/api/products'),
    'Products retrieved successfully',
    {
      items: [product],
      pagination: {
        page: 1,
        limit: 20,
        totalItems: 1,
        totalPages: 1,
      },
    }
  );

  assert.deepEqual(calls, [
    [
      'listProducts',
      { sort: 'newest', page: 1, limit: 20 },
    ],
  ]);
});

test('GET products forwards normalized filters', async t => {
  const { request, calls } = await start(t);

  const result = await request(
    '/api/products?search=%20Kit%20' +
    '&categoryId=2&vendorId=3' +
    '&transactionType=PURCHASE&mechanism=TIERED' +
    '&sort=price_asc&page=1&limit=10'
  );

  assert.equal(result.status, 200);

  assert.deepEqual(calls, [
    [
      'listProducts',
      {
        search: 'Kit',
        categoryId: 2,
        vendorId: 3,
        transactionType: 'PURCHASE',
        mechanism: 'TIERED',
        sort: 'price_asc',
        page: 1,
        limit: 10,
      },
    ],
  ]);
});

test('GET product detail passes numeric ID', async t => {
  const { request, calls } = await start(t);

  assertSuccess(
    await request('/api/products/1'),
    'Product retrieved successfully',
    {
      ...product,
      description: 'Demo product',
      priceTiers: tiers,
    }
  );

  assert.deepEqual(calls, [
    ['getProduct', 1],
  ]);
});

test('GET price tiers returns array', async t => {
  const { request, calls } = await start(t);

  assertSuccess(
    await request('/api/products/1/price-tiers'),
    'Price tiers retrieved successfully',
    tiers
  );

  assert.deepEqual(calls, [
    ['getPriceTiers', 1],
  ]);
});

test('GET price estimate returns service data', async t => {
  const { request, calls } = await start(t);

  assertSuccess(
    await request('/api/products/1/price-estimate?qty=75'),
    'Price estimated successfully',
    estimate
  );

  assert.deepEqual(calls, [
    ['estimatePrice', 1, { qty: 75 }],
  ]);
});

test('GET vendor returns public profile', async t => {
  const { request, calls } = await start(t);

  assertSuccess(
    await request('/api/vendors/3'),
    'Vendor retrieved successfully',
    vendor
  );

  assert.deepEqual(calls, [
    ['getVendor', 3],
  ]);
});

test('all marketplace GET routes allow public browsing', async t => {
  const { request } = await start(t);

  const paths = [
    '/api/categories',
    '/api/products',
    '/api/products/1',
    '/api/products/1/price-tiers',
    '/api/products/1/price-estimate?qty=75',
    '/api/vendors/3',
  ];

  for (const path of paths) {
    assert.equal(
      (await request(path)).status,
      200
    );

    assert.equal(
      (await request(path, {
        headers: {
          Authorization: 'Bearer invalid-test-token',
        },
      })).status,
      200
    );
  }
});

test('invalid catalog parameters stop before service', async t => {
  const { request, calls } = await start(t);

  for (const [query, field] of [
    ['limit=101', 'limit'],
    ['page=1&page=2', 'page'],
    ['sort=unknown', 'sort'],
    ['search%5Bx%5D=kit', 'query'],
    ['unexpected=1', 'query'],
  ]) {
    assertValidation(
      await request(`/api/products?${query}`),
      field
    );
  }

  assert.deepEqual(calls, []);
});

test('invalid path IDs stop before service', async t => {
  const { request, calls } = await start(t);

  for (const path of [
    '/api/products/0',
    '/api/products/abc',
    '/api/products/01/price-tiers',
    '/api/products/1e2/price-estimate?qty=75',
    '/api/vendors/9007199254740992',
  ]) {
    assertValidation(await request(path), 'id');
  }

  assert.deepEqual(calls, []);
});

test('reference and detail routes reject query parameters', async t => {
  const { request, calls } = await start(t);

  for (const path of [
    '/api/categories?extra=1',
    '/api/products/1?page=2',
    '/api/products/1/price-tiers?qty=75',
    '/api/vendors/3?private=true',
  ]) {
    assertValidation(
      await request(path),
      'query'
    );
  }

  assert.deepEqual(calls, []);
});

test('invalid estimate parameters stop before service', async t => {
  const { request, calls } = await start(t);

  for (const [query, field] of [
    ['', 'qty'],
    ['qty=0', 'qty'],
    ['qty=2&qty=3', 'qty'],
    ['qty=2&rentalStartDate=2026-02-29', 'rentalStartDate'],
    ['qty=2&serviceScheduledAt=test', 'query'],
  ]) {
    assertValidation(
      await request(
        `/api/products/1/price-estimate?${query}`
      ),
      field
    );
  }

  assert.deepEqual(calls, []);
});

test('malformed encoding is rejected safely', async t => {
  const { request, calls } = await start(t);

  assertValidation(
    await request('/api/products?search=%ZZ'),
    'query'
  );

  assert.deepEqual(calls, []);
});

test('semantic service validation becomes HTTP 400', async t => {
  const { request } = await start(t, {
    estimatePrice() {
      return {
        data: null,
        errors: [{
          field: 'qty',
          message: 'Quantity is below minimum order',
        }],
      };
    },
  });

  const result = await request(
    '/api/products/1/price-estimate?qty=1'
  );

  assertValidation(result, 'qty');

  assert.equal(
    result.headers.get('cache-control'),
    'no-store'
  );
});

test('missing product becomes safe HTTP 404', async t => {
  const { request } = await start(t, {
    getProduct() {
      throw new AppError({
        status: 404,
        publicMessage: 'Product not found',
        publicCode: 'PRODUCT_NOT_FOUND',
      });
    },
  });

  const result = await request('/api/products/999');

  assert.equal(result.status, 404);

  assert.deepEqual(result.body, {
    success: false,
    message: 'Product not found',
    code: 'PRODUCT_NOT_FOUND',
  });
});

test('pricing conflict becomes HTTP 409', async t => {
  const { request } = await start(t, {
    estimatePrice() {
      throw new AppError({
        status: 409,
        publicMessage: 'Product price tiers are inconsistent',
        publicCode: 'PRICE_TIER_CONFLICT',
      });
    },
  });

  const result = await request(
    '/api/products/1/price-estimate?qty=75'
  );

  assert.equal(result.status, 409);

  assert.deepEqual(result.body, {
    success: false,
    message: 'Product price tiers are inconsistent',
    code: 'PRICE_TIER_CONFLICT',
  });
});

test('unexpected service failure exposes no internal details', async t => {
  const { request } = await start(t, {
    listProducts() {
      throw new Error('Internal fixture failure');
    },
  });

  const result = await request('/api/products');

  assert.equal(result.status, 500);

  assert.deepEqual(result.body, {
    success: false,
    message: 'Internal server error',
    code: 'INTERNAL_SERVER_ERROR',
  });
});

test('app preserves root health auth and unknown routes', async t => {
  const { request } = await start(t);

  assert.equal(
    (await request('/')).status,
    200
  );

  assert.equal(
    (await request('/api/health')).body.database,
    'connected'
  );

  assert.deepEqual(
    (await request('/api/auth/probe')).body,
    { auth: 'ok' }
  );

  const missing = await request('/api/unknown');

  assert.equal(missing.status, 404);
  assert.equal(missing.body.code, 'ROUTE_NOT_FOUND');
});

test('marketplace router remains optional', async t => {
  const { request } = await start(t, {}, {
    mount: false,
  });

  assert.equal(
    (await request('/api/products')).status,
    404
  );

  assert.equal(
    (await request('/api/health')).status,
    200
  );
});