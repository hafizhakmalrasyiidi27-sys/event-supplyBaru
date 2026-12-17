import express from 'express';

export function createMarketplaceRouter({
  marketplaceController,
}) {
  const router = express.Router();

  function noStore(req, res, next) {
    res.set('Cache-Control', 'no-store');
    return next();
  }

  router.get(
    '/categories',
    noStore,
    marketplaceController.listCategories
  );

  router.get(
    '/products',
    noStore,
    marketplaceController.listProducts
  );

  router.get(
    '/products/:id/price-tiers',
    noStore,
    marketplaceController.getPriceTiers
  );

  router.get(
    '/products/:id/price-estimate',
    noStore,
    marketplaceController.estimatePrice
  );

  router.get(
    '/products/:id',
    noStore,
    marketplaceController.getProduct
  );

  router.get(
    '/vendors/:id',
    noStore,
    marketplaceController.getVendor
  );

  return router;
}