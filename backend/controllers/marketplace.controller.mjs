import {
  validateProductListQuery,
  validateIdParams,
  validateEmptyQuery,
  validatePriceEstimateQuery,
} from '../utils/marketplace-validation.mjs';

import {
  sendSuccess,
  sendValidationError,
} from '../utils/response.mjs';

function readQuery(req) {
  const query = Object.create(null);
  const index = req.originalUrl.indexOf('?');

  if (index === -1) {
    return { data: query, errors: [] };
  }

  const raw = req.originalUrl.slice(index);

  try {
    // Reject malformed percent encoding.
    decodeURIComponent(raw);
  } catch {
    return {
      data: null,
      errors: [{
        field: 'query',
        message: 'Invalid query encoding',
      }],
    };
  }

  for (const [key, value] of new URLSearchParams(raw)) {
    if (Object.hasOwn(query, key)) {
      // Duplicate values must fail validation.
      query[key] = [];
    } else {
      query[key] = value;
    }
  }

  return { data: query, errors: [] };
}

export function createMarketplaceController({
  marketplaceService,
}) {
  function createHandler({
    requiresId = false,
    queryValidator = validateEmptyQuery,
    message,
    execute,
    returnsValidation = false,
  }) {
    return async function handler(req, res) {
      const parsed = readQuery(req);

      if (parsed.errors.length) {
        return sendValidationError(res, {
          errors: parsed.errors,
        });
      }

      const query = queryValidator(parsed.data);

      const params = requiresId
        ? validateIdParams(req.params)
        : { data: {}, errors: [] };

      const errors = [
        ...params.errors,
        ...query.errors,
      ];

      if (errors.length) {
        return sendValidationError(res, { errors });
      }

      const result = await execute({
        id: params.data.id,
        query: query.data,
      });

      if (returnsValidation) {
        if (result.errors.length) {
          return sendValidationError(res, {
            errors: result.errors,
          });
        }

        return sendSuccess(res, {
          message,
          data: result.data,
        });
      }

      return sendSuccess(res, {
        message,
        data: result,
      });
    };
  }

  const listCategories = createHandler({
    message: 'Categories retrieved successfully',
    execute: () => marketplaceService.listCategories(),
  });

  const listProducts = createHandler({
    queryValidator: validateProductListQuery,
    message: 'Products retrieved successfully',
    execute: ({ query }) =>
      marketplaceService.listProducts(query),
  });

  const getProduct = createHandler({
    requiresId: true,
    message: 'Product retrieved successfully',
    execute: ({ id }) =>
      marketplaceService.getProduct(id),
  });

  const getPriceTiers = createHandler({
    requiresId: true,
    message: 'Price tiers retrieved successfully',
    execute: ({ id }) =>
      marketplaceService.getPriceTiers(id),
  });

  const estimatePrice = createHandler({
    requiresId: true,
    queryValidator: validatePriceEstimateQuery,
    message: 'Price estimated successfully',
    returnsValidation: true,
    execute: ({ id, query }) =>
      marketplaceService.estimatePrice(id, query),
  });

  const getVendor = createHandler({
    requiresId: true,
    message: 'Vendor retrieved successfully',
    execute: ({ id }) =>
      marketplaceService.getVendor(id),
  });

  return {
    listCategories,
    listProducts,
    getProduct,
    getPriceTiers,
    estimatePrice,
    getVendor,
  };
}