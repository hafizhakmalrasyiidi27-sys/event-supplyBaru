import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';

import { createApp } from '../app.mjs';
import { migrateDatabase } from '../database/migrate.mjs';
import { createCategoriesRepository } from '../repositories/categories.mjs';
import { createProductsRepository } from '../repositories/products.mjs';
import { createVendorsRepository } from '../repositories/vendors.mjs';

import {
  createMarketplaceRuntime,
} from '../runtime/marketplace-runtime.mjs';

// All repository records are fictional test fixtures.

const product = {
  id: 1,
  name: 'Demo Rental Product',
  description: 'Demo product description',
  categoryId: 2,
  categoryName: 'Equipment',
  vendorId: 3,
  vendorName: 'Demo Vendor',
  verificationStatus: 'VERIFIED',
  transactionType: 'RENTAL',
  mechanism: 'TIERED',
  unit: 'pcs',
  minOrder: 1,
  startingPrice: 100000,
  stock: 10,
  rentalPriceUnit: 'DAY',
};

const category = {
  id: 2,
  name: 'Equipment',
  description: null,
};

const vendor = {
  id: 3,
  name: 'Demo Vendor',
  address: null,
  description: null,
  verificationStatus: 'VERIFIED',
};

const tiers = [
  {
    minQty: 1,
    maxQty: null,
    unitPrice: 100000,
  },
];

function fixture(t, version = 1) {
  const db = new DatabaseSync(':memory:');

  t.after(() => db.close());

  // Version marker only.
  // Actual marketplace schema integration is tested later.
  db.exec(`PRAGMA user_version = ${version}`);

  const calls = [];

  const dependencies = {
    db,

    createProductsRepository(connection) {
      calls.push(['products', connection]);

      return {
        listPublic() {
          return {
            rows: [product],
            totalItems: 1,
          };
        },

        findPublicById(id) {
          // A transaction must already be active.
          assert.throws(
            () => connection.exec('BEGIN')
          );

          return id === 1 ? product : null;
        },

        listPriceTiers(id) {
          return id === 1 ? tiers : [];
        },

        findMatchingPriceTiers(id) {
          assert.throws(
            () => connection.exec('BEGIN')
          );

          return id === 1 ? tiers : [];
        },
      };
    },

    createCategoriesRepository(connection) {
      calls.push(['categories', connection]);

      return {
        listPublic() {
          return [category];
        },
      };
    },

    createVendorsRepository(connection) {
      calls.push(['vendors', connection]);

      return {
        findPublicById(id) {
          return id === 3 ? vendor : null;
        },
      };
    },

    clock: () => new Date(
      '2026-12-16T17:00:00Z'
    ),
  };

  return {
    db,
    dependencies,
    calls,
  };
}

// 01
test('runtime requires SQLite dependency', () => {
  assert.throws(
    () => createMarketplaceRuntime({
      db: null,
    }),
    TypeError
  );
});

// 02
test('runtime rejects unsupported database versions', t => {
  for (const version of [0, 4]) {
    const { dependencies, calls } =
      fixture(t, version);

    assert.throws(
      () => createMarketplaceRuntime(dependencies),
      /requires database schema version 1, 2 or 3/
    );

    // Repository factories must not be called.
    assert.deepEqual(calls, []);
  }
});

test('runtime rejects schema v3 without required catalogue tables', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  await migrateDatabase(db);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 3);
  db.exec('DROP TABLE price_tiers');

  assert.throws(() => createMarketplaceRuntime({
    db, createCategoriesRepository, createProductsRepository, createVendorsRepository,
  }), { code: 'ERR_SQLITE_ERROR', message: /no such table: price_tiers/ });
});

// 03
test('runtime requires all repository factories', t => {
  const { dependencies, calls } = fixture(t);

  for (const factory of [
    'createProductsRepository',
    'createCategoriesRepository',
    'createVendorsRepository',
  ]) {
    assert.throws(
      () => createMarketplaceRuntime({
        ...dependencies,
        [factory]: undefined,
      }),
      TypeError
    );
  }

  assert.deepEqual(calls, []);
});

// 04
test('runtime rejects incomplete repository interfaces', t => {
  const { dependencies } = fixture(t);

  for (const factory of [
    'createProductsRepository',
    'createCategoriesRepository',
    'createVendorsRepository',
  ]) {
    assert.throws(
      () => createMarketplaceRuntime({
        ...dependencies,
        [factory]: () => ({}),
      }),
      TypeError
    );
  }
});

// 05
test('runtime validates clock dependency', t => {
  const { dependencies } = fixture(t);

  assert.throws(
    () => createMarketplaceRuntime({
      ...dependencies,
      clock: 'invalid',
    }),
    TypeError
  );
});

// 06
test('runtime injects the same SQLite connection', t => {
  const { dependencies, db, calls } = fixture(t);

  const runtime =
    createMarketplaceRuntime(dependencies);

  assert.equal(
    typeof runtime.marketplaceRouter,
    'function'
  );

  assert.equal(
    typeof runtime.marketplaceService.estimatePrice,
    'function'
  );

  assert.deepEqual(calls, [
    ['products', db],
    ['categories', db],
    ['vendors', db],
  ]);
});

// 07
test('runtime wires pricing service and actual read snapshot', t => {
  const { dependencies, db } = fixture(t);

  const { marketplaceService } =
    createMarketplaceRuntime(dependencies);

  const result = marketplaceService.estimatePrice(
    1,
    {
      qty: 3,
      rentalStartDate: '2026-12-20',
      rentalEndDate: '2026-12-23',
    }
  );

  assert.deepEqual(result, {
    data: {
      productId: 1,
      transactionType: 'RENTAL',
      mechanism: 'TIERED',
      quantity: 3,
      unitPrice: 100000,
      subtotal: 900000,
      rentalDays: 3,
      isEstimate: true,
      requiresQuotation: false,
    },
    errors: [],
  });

  // No transaction should remain open.
  db.exec('BEGIN');
  db.exec('ROLLBACK');
});

// 08
test('runtime router mounts into the actual Express app', async t => {
  const { dependencies, db } = fixture(t);

  const { marketplaceRouter } =
    createMarketplaceRuntime(dependencies);

  const app = createApp({
    db,
    marketplaceRouter,
  });

  const server = app.listen(
    0,
    '127.0.0.1'
  );

  try {
    await once(server, 'listening');

    const base =
      `http://127.0.0.1:${server.address().port}`;

    const response = await fetch(
      `${base}/api/categories`,
      {
        signal: AbortSignal.timeout(5000),
      }
    );

    assert.equal(response.status, 200);

    assert.equal(
      response.headers.get('cache-control'),
      'no-store'
    );

    assert.deepEqual(
      await response.json(),
      {
        success: true,
        message: 'Categories retrieved successfully',
        data: [category],
      }
    );

    const estimateResponse = await fetch(
      `${base}/api/products/1/price-estimate` +
      '?qty=3' +
      '&rentalStartDate=2026-12-20' +
      '&rentalEndDate=2026-12-23',
      {
        signal: AbortSignal.timeout(5000),
      }
    );

    assert.equal(estimateResponse.status, 200);

    const body = await estimateResponse.json();

    assert.equal(body.success, true);
    assert.equal(body.data.subtotal, 900000);
    assert.equal(body.data.rentalDays, 3);
  } finally {
    if (server.listening) {
      const closed = new Promise((resolve, reject) => {
        server.close(error => {
          if (error) reject(error);
          else resolve();
        });
      });

      server.closeAllConnections();

      await closed;
    }
  }
});
