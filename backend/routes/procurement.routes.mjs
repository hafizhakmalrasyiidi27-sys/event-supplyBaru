import express from 'express';

import { managementHandler } from '../controllers/management.controller.mjs';
import { requireRoles } from '../middleware/rbac.mjs';
import { createOrderWorkflowRouter } from './order-workflow.routes.mjs';

export function createProcurementRouter({ service, authenticate, orderWorkflow, reviews }) {
  const router = express.Router();
  const student = requireRoles('STUDENT');
  const root = '/procurement-lists';
  const own = `${root}/:listId`;
  const items = `${own}/items`;
  const item = `${items}/:itemId`;
  router.use([root, '/orders'], (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    return next();
  });
  router.get(root, authenticate, student, managementHandler(
    req => service.listOwn(req.auth, req.query), 'Procurement lists retrieved successfully',
  ));
  router.post(root, authenticate, student, managementHandler(
    req => service.createOwn(req.auth, req.body, req.query), 'Procurement list created successfully', { status: 201 },
  ));
  router.get(own, authenticate, student, managementHandler(
    req => service.getOwn(req.auth, req.params, req.query), 'Procurement list retrieved successfully',
  ));
  router.patch(own, authenticate, student, managementHandler(
    req => service.updateOwn(req.auth, req.params, req.body, req.query), 'Procurement list updated successfully',
  ));
  router.post(items, authenticate, student, managementHandler(
    req => service.addItem(req.auth, req.params, req.body, req.query), 'Procurement item added successfully', { status: 201 },
  ));
  router.patch(item, authenticate, student, managementHandler(
    req => service.changeItem(req.auth, req.params, req.body, req.query), 'Procurement item updated successfully',
  ));
  router.delete(item, authenticate, student, managementHandler(
    req => service.removeItem(req.auth, req.params, req.query), 'Procurement item removed successfully', { allowNoContent: true },
  ));
  router.post(`${own}/checkout`, authenticate, student, managementHandler(
    req => service.checkout(req.auth, req.params, req.body, req.query), 'Procurement checked out successfully', { status: 201 },
  ));
  router.get('/orders', authenticate, student, managementHandler(
    req => service.listOrders(req.auth, req.query), 'Orders retrieved successfully',
  ));
  router.get('/orders/:orderId', authenticate, student, managementHandler(
    req => service.getOrder(req.auth, req.params, req.query), 'Order retrieved successfully',
  ));
  if (orderWorkflow) router.use(createOrderWorkflowRouter({ service: orderWorkflow, authenticate, role: 'STUDENT' }));
  if (reviews) {
    router.get('/orders/:orderId/review', authenticate, student, managementHandler(
      req => reviews.get(req.auth, req.params, req.query), 'Review retrieved successfully',
    ));
    router.post('/orders/:orderId/review', authenticate, student, managementHandler(
      req => reviews.create(req.auth, req.params, req.query, req.body), 'Review submitted successfully', { status: 201 },
    ));
  }
  return router;
}
