import { createReadSnapshot } from '../utils/read-snapshot.mjs';

import {
  createMarketplaceService,
} from '../services/marketplace.service.mjs';

import {
  createMarketplaceController,
} from '../controllers/marketplace.controller.mjs';

import {
  createMarketplaceRouter,
} from '../routes/marketplace.routes.mjs';

function requireFactory(factory, name) {
  if (typeof factory !== 'function') {
    throw new TypeError(`${name} factory is required`);
  }
}

function requireRepository(repository, methods, name) {
  if (
    repository === null ||
    typeof repository !== 'object'
  ) {
    throw new TypeError(`Invalid ${name} repository`);
  }

  for (const method of methods) {
    if (typeof repository[method] !== 'function') {
      throw new TypeError(
        `${name} repository requires ${method}`
      );
    }
  }

  return repository;
}

export function createMarketplaceRuntime({
  db,
  createProductsRepository,
  createCategoriesRepository,
  createVendorsRepository,
  clock = () => new Date(),
}) {
  if (
    typeof db?.prepare !== 'function' ||
    typeof db?.exec !== 'function'
  ) {
    throw new TypeError(
      'SQLite database dependency is required'
    );
  }

  const version = db.prepare(
    'PRAGMA user_version'
  ).get().user_version;

  if (![1, 2, 3].includes(version)) {
    throw new Error(
      'Marketplace requires database schema version 1, 2 or 3'
    );
  }

  requireFactory(
    createProductsRepository,
    'Products'
  );

  requireFactory(
    createCategoriesRepository,
    'Categories'
  );

  requireFactory(
    createVendorsRepository,
    'Vendors'
  );

  if (typeof clock !== 'function') {
    throw new TypeError('Clock must be a function');
  }

  const products = requireRepository(
    createProductsRepository(db),
    [
      'listPublic',
      'findPublicById',
      'listPriceTiers',
      'findMatchingPriceTiers',
    ],
    'Products'
  );

  const categories = requireRepository(
    createCategoriesRepository(db),
    ['listPublic'],
    'Categories'
  );

  const vendors = requireRepository(
    createVendorsRepository(db),
    ['findPublicById'],
    'Vendors'
  );

  const withReadSnapshot = createReadSnapshot(db);

  const marketplaceService = createMarketplaceService({
    products,
    categories,
    vendors,
    withReadSnapshot,
    clock,
  });

  const marketplaceController =
    createMarketplaceController({
      marketplaceService,
    });

  const marketplaceRouter =
    createMarketplaceRouter({
      marketplaceController,
    });

  return {
    marketplaceService,
    marketplaceRouter,
  };
}
