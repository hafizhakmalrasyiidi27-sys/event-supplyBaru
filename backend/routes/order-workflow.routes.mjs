import express from 'express';

import { managementHandler } from '../controllers/management.controller.mjs';
import { requireRoles } from '../middleware/rbac.mjs';

export function createOrderWorkflowRouter({ service, authenticate, role }) {
  const router = express.Router();
  const guard = [authenticate, requireRoles(role)];
  const order = '/orders/:orderId';
  router.use('/orders', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  if (role !== 'STUDENT') {
    router.get('/orders', ...guard, managementHandler(
      req => service.list(req.auth, role, req.query), 'Orders retrieved successfully',
    ));
    router.get(order, ...guard, managementHandler(
      req => service.detail(req.auth, role, req.params, req.query), 'Order retrieved successfully',
    ));
  }
  if (role === 'ADMIN') return router;

  router.patch(`${order}/status`, ...guard, managementHandler(
    req => service.transition(req.auth, role, req.params, req.body, req.query), 'Order status updated successfully',
  ));
  router.get(`${order}/quotations`, ...guard, managementHandler(
    req => service.listQuotes(req.auth, role, req.params, req.query), 'Quotations retrieved successfully',
  ));
  if (role === 'VENDOR') router.post(`${order}/quotations`, ...guard, managementHandler(
    req => service.offer(req.auth, req.params, req.body, req.query), 'Quotation offered successfully', { status: 201 },
  ));
  if (role === 'STUDENT') router.post(`${order}/quotations/accept`, ...guard, managementHandler(
    req => service.accept(req.auth, req.params, req.body, req.query), 'Quotation accepted successfully',
  ));
  if (role === 'STUDENT') router.post(`${order}/quotations/reject`, ...guard, managementHandler(
    req => service.reject(req.auth, req.params, req.body, req.query), 'Quotation rejected successfully',
  ));
  return router;
}
