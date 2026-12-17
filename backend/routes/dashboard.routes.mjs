import express from 'express';
import { requireRoles } from '../middleware/rbac.mjs';
import { managementHandler } from '../controllers/management.controller.mjs';

function createDashboardRouter(role, authenticate, overview) {
  const router = express.Router();
  router.get('/dashboard/overview', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  }, authenticate, requireRoles(role), managementHandler(
    req => overview(req.auth, req.query), 'Dashboard overview retrieved successfully',
  ));
  return router;
}

export function createAdminDashboardRouter({ dashboardService, authenticate }) {
  return createDashboardRouter('ADMIN', authenticate, dashboardService.getAdminOverview);
}

export function createVendorDashboardRouter({ dashboardService, authenticate }) {
  return createDashboardRouter('VENDOR', authenticate, dashboardService.getVendorOverview);
}
