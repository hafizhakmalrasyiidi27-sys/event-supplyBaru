import express from 'express';

import { requireRoles } from '../middleware/rbac.mjs';
import { managementHandler } from '../controllers/management.controller.mjs';

export function createAdminProductRouter({ adminProductService, authenticate, mountModeration = true }) {
  const router = express.Router();
  const adminOnly = requireRoles('ADMIN');

  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.get('/products', authenticate, adminOnly, managementHandler(
    req => adminProductService.listProducts(req.auth, req.query), 'Products retrieved successfully',
  ));
  router.get('/products/:id', authenticate, adminOnly, managementHandler(
    req => adminProductService.getProductDetail(req.auth, req.params, req.query), 'Product retrieved successfully',
  ));
  if (mountModeration) router.patch('/products/:id/moderation', authenticate, adminOnly, managementHandler(
    req => adminProductService.updateProductModeration(req.auth, req.params, req.body, req.query),
    'Product moderation updated successfully', { allowNoContent: true },
  ));

  return router;
}
