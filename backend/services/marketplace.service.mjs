import { AppError } from '../utils/app-error.mjs';

import {
  mapCategory,
  mapPublicVendor,
  mapPriceTier,
  mapProductSummary,
  mapProductDetail,
} from '../utils/product-mapper.mjs';

import {
  validateEstimateForProduct,
} from '../utils/marketplace-validation.mjs';

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);

function fail(status, publicMessage, publicCode) {
  throw new AppError({
    status,
    publicMessage,
    publicCode,
  });
}

function requireArray(value) {
  if (!Array.isArray(value)) {
    throw new TypeError('Invalid internal marketplace collection');
  }

  return value;
}

function validateCount(value) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new TypeError('Invalid internal product count');
  }

  return value;
}

function validationFailure(field, message) {
  return {
    data: null,
    errors: [{ field, message }],
  };
}

function calculateSubtotal(quantity, unitPrice, rentalDays) {
  const subtotal =
    BigInt(quantity) *
    BigInt(unitPrice) *
    BigInt(rentalDays ?? 1);

  if (subtotal > MAX_SAFE) return null;

  return Number(subtotal);
}

export function createMarketplaceService({
  products,
  categories,
  vendors,
  withReadSnapshot,
  clock = () => new Date(),
}) {
  if (typeof withReadSnapshot !== 'function') {
    throw new TypeError('Read snapshot dependency is required');
  }

  function requireProduct(id) {
    const row = products.findPublicById(id);

    if (row === null) {
      fail(
        404,
        'Product not found',
        'PRODUCT_NOT_FOUND'
      );
    }

    const product = mapProductSummary(row);

    if (product.id !== id) {
      throw new TypeError('Unexpected internal product ID');
    }

    return { row, product };
  }

  function listCategories() {
    const rows = requireArray(categories.listPublic());

    return Array.from(rows, mapCategory);
  }

  function listProducts(query) {
    const {
      page,
      limit,
      ...filters
    } = query;

    const offset = (page - 1) * limit;

    const result = products.listPublic({
      ...filters,
      limit,
      offset,
    });

    const rows = requireArray(result.rows);
    const totalItems = validateCount(result.totalItems);

    const expectedLength = Math.min(
      limit,
      Math.max(0, totalItems - offset)
    );

    if (rows.length !== expectedLength) {
      throw new TypeError('Inconsistent internal pagination');
    }

    return {
      items: Array.from(rows, mapProductSummary),
      pagination: {
        page,
        limit,
        totalItems,
        totalPages: Math.ceil(totalItems / limit),
      },
    };
  }

  function getProduct(id) {
    return withReadSnapshot(() => {
      const { row, product } = requireProduct(id);

      const tiers = product.mechanism === 'TIERED'
        ? Array.from(
            requireArray(products.listPriceTiers(id)),
            mapPriceTier
          )
        : [];

      return mapProductDetail(row, tiers);
    });
  }

  function getPriceTiers(id) {
    return withReadSnapshot(() => {
      const { product } = requireProduct(id);

      if (product.mechanism === 'RFQ') return [];

      return Array.from(
        requireArray(products.listPriceTiers(id)),
        mapPriceTier
      );
    });
  }

  function getVendor(id) {
    const row = vendors.findPublicById(id);

    if (row === null) {
      fail(
        404,
        'Vendor not found',
        'VENDOR_NOT_FOUND'
      );
    }

    const vendor = mapPublicVendor(row);

    if (vendor.id !== id) {
      throw new TypeError('Unexpected internal vendor ID');
    }

    return vendor;
  }

  function estimatePrice(id, query) {
    return withReadSnapshot(() => {
      const { product } = requireProduct(id);

      if (!Number.isSafeInteger(query.qty) || query.qty < 1) {
        throw new TypeError('Expected validated quantity');
      }

      const validation = validateEstimateForProduct(
        query,
        product,
        { now: clock() }
      );

      if (validation.errors.length) {
        return validation;
      }

      const quantity = validation.data.qty;
      const rentalDays = validation.data.rentalDays;

      const estimate = {
        productId: product.id,
        transactionType: product.transactionType,
        mechanism: product.mechanism,
        quantity,
        unitPrice: null,
        subtotal: null,
        rentalDays,
        isEstimate: true,
        requiresQuotation: product.mechanism === 'RFQ',
      };

      if (product.mechanism === 'RFQ') {
        return {
          data: estimate,
          errors: [],
        };
      }

      const tiers = Array.from(
        requireArray(
          products.findMatchingPriceTiers(id, quantity)
        ),
        mapPriceTier
      );

      for (const tier of tiers) {
        if (
          quantity < tier.minQty ||
          (tier.maxQty !== null && quantity > tier.maxQty)
        ) {
          throw new TypeError('Unexpected non-matching price tier');
        }
      }

      if (tiers.length === 0) {
        fail(
          409,
          'No price tier matches the requested quantity',
          'PRICE_TIER_NOT_FOUND'
        );
      }

      if (tiers.length > 1) {
        fail(
          409,
          'Product price tiers are inconsistent',
          'PRICE_TIER_CONFLICT'
        );
      }

      const unitPrice = tiers[0].unitPrice;

      const subtotal = calculateSubtotal(
        quantity,
        unitPrice,
        rentalDays
      );

      if (subtotal === null) {
        return validationFailure(
          'qty',
          'Estimated subtotal exceeds the supported range'
        );
      }

      return {
        data: {
          ...estimate,
          unitPrice,
          subtotal,
        },
        errors: [],
      };
    });
  }

  return {
    listCategories,
    listProducts,
    getProduct,
    getPriceTiers,
    getVendor,
    estimatePrice,
  };
}