import express from 'express';

import { managementHandler } from '../controllers/management.controller.mjs';
import { requireRoles } from '../middleware/rbac.mjs';

export function createVendorProfileRouter({ service, authenticate }) {
  const router = express.Router();
  const vendor = requireRoles('VENDOR');
  router.get('/profile', authenticate, vendor, managementHandler(
    req => service.getOwnProfile(req.auth, req.query), 'Vendor profile retrieved successfully',
  ));
  router.post('/profile', authenticate, vendor, managementHandler(
    req => service.createOwnProfile(req.auth, req.body, req.query), 'Vendor profile created successfully', { status: 201 },
  ));
  router.patch('/profile', authenticate, vendor, managementHandler(
    req => service.updateOwnProfile(req.auth, req.body, req.query), 'Vendor profile updated successfully',
  ));
  router.post('/profile/resubmit', authenticate, vendor, managementHandler(
    req => service.resubmitOwnProfile(req.auth, req.body, req.query), 'Vendor profile resubmitted successfully',
  ));
  return router;
}

export function createAdminDirectoryRouter({ vendors, users, authenticate, mountVerification = false }) {
  const router = express.Router();
  const admin = requireRoles('ADMIN');
  router.get('/vendors', authenticate, admin, managementHandler(
    req => vendors.listVendors(req.auth, req.query), 'Vendors retrieved successfully',
  ));
  router.get('/vendors/:id', authenticate, admin, managementHandler(
    req => vendors.getVendorReview(req.auth, req.params, req.query), undefined, { serialized: true },
  ));
  if (mountVerification) router.patch('/vendors/:id/verification', authenticate, admin, managementHandler(
    req => vendors.updateVendorVerification(req.auth, req.params, req.body, req.query, req.headersDistinct['if-match']),
    undefined, { serialized: true },
  ));
  router.get('/users', authenticate, admin, managementHandler(
    req => users.listUsers(req.auth, req.query), 'Users retrieved successfully',
  ));
  router.get('/users/:id', authenticate, admin, managementHandler(
    req => users.getUserDetail(req.auth, req.params, req.query), 'User retrieved successfully',
  ));
  router.patch('/users/:id/status', authenticate, admin, managementHandler(
    req => users.updateUserStatus(req.auth, req.params, req.body, req.query), 'User status updated successfully',
  ));
  return router;
}

export function createVendorProductRouter({ service, authenticate, mountPublication = false, mountInventory = false }) {
  const router = express.Router();
  const vendor = requireRoles('VENDOR');
  router.get('/products', authenticate, vendor, managementHandler(
    req => service.listOwnProducts(req.auth, req.query), 'Products retrieved successfully',
  ));
  router.post('/products', authenticate, vendor, managementHandler(
    req => service.createProductDraft(req.auth, req.body, req.query), 'Product draft created successfully', { status: 201 },
  ));
  router.get('/products/:id', authenticate, vendor, managementHandler(
    req => service.getOwnProduct(req.auth, req.params, req.query), 'Product retrieved successfully',
  ));
  router.patch('/products/:id', authenticate, vendor, managementHandler(
    req => service.updateOwnProduct(req.auth, req.params, req.body, req.query), 'Product updated successfully',
  ));
  router.put('/products/:id/price-tiers', authenticate, vendor, managementHandler(
    req => service.replaceOwnPriceTiers(req.auth, req.params, req.body, req.query), 'Product price tiers replaced successfully',
  ));
  if (mountPublication) router.patch('/products/:id/publication', authenticate, vendor, managementHandler(
    req => service.updateOwnPublication(req.auth, req.params, req.body, req.query),
    'Product publication updated successfully', { allowNoContent: true },
  ));
  if (mountInventory) router.patch('/products/:id/inventory', authenticate, vendor, managementHandler(
    req => service.adjustOwnStock(req.auth, req.params, req.body, req.query),
    'Product stock updated successfully',
  ));
  return router;
}
