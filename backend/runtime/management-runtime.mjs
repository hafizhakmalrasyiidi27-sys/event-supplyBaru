import express from 'express';
import { managementHandler } from '../controllers/management.controller.mjs';
import { requireRoles } from '../middleware/rbac.mjs';

import { hasVendorReviewCapability } from '../database/vendor-review-capability.mjs';
import { hasProductManagementPersistence } from '../repositories/product-management.mjs';
import { createAdminProductRouter } from '../routes/admin-product.routes.mjs';
import { createOrderWorkflowRouter } from '../routes/order-workflow.routes.mjs';
import { createAdminDashboardRouter, createVendorDashboardRouter } from '../routes/dashboard.routes.mjs';
import { createAdminDirectoryRouter, createVendorProductRouter, createVendorProfileRouter } from '../routes/management.routes.mjs';
import { createAdminProductService } from '../services/admin-product.service.mjs';
import { createAdminUserService } from '../services/admin-user.service.mjs';
import { createAdminVendorService } from '../services/admin-vendor.service.mjs';
import { createDashboardService } from '../services/dashboard.service.mjs';
import { createOrderWorkflowService } from '../services/order-workflow.service.mjs';
import { createReviewService } from '../services/review.service.mjs';
import { createVendorProductService } from '../services/vendor-product.service.mjs';
import { createVendorProfileService } from '../services/vendor-profile.service.mjs';
import { createVendorReviewTag } from '../utils/vendor-review-etag.mjs';

export function createManagementRuntime({
  db, authenticate, now = Date.now, approvals = {}, createInventoryRepository, av39Environment = process.env,
} = {}) {
  if (typeof authenticate !== 'function') throw new TypeError('Management requires existing authentication middleware');
  const persistenceApproved = approvals.productPersistence === true && hasProductManagementPersistence(db);
  const marketplaceVisibilityApproved = persistenceApproved && approvals.marketplaceVisibility === true;
  const publicationApproved = marketplaceVisibilityApproved && approvals.productPublication === true;
  const moderationApproved = marketplaceVisibilityApproved && approvals.productModeration === true;
  const reviewTag = approvals.vendorVerification === true && hasVendorReviewCapability(db)
    ? createVendorReviewTag(av39Environment)
    : null;
  const dashboardService = createDashboardService({ db, now, capabilities: {
    moderationApproved: persistenceApproved,
    marketplaceVisibilityApproved,
    ordersApproved: approvals.orderReporting === true,
    completionHistoryApproved: approvals.completionHistory === true,
    rfqWorkflowApproved: approvals.orderWorkflow === true,
  } });

  const managementRouter = express.Router();
  managementRouter.use('/admin', createAdminDirectoryRouter({
    vendors: createAdminVendorService({ db, now, reviewTag }),
    users: createAdminUserService({ db, now }),
    authenticate,
    mountVerification: reviewTag !== null,
  }), createAdminDashboardRouter({ dashboardService, authenticate }));
  managementRouter.use('/vendor', createVendorProfileRouter({
    service: createVendorProfileService({ db, now }), authenticate,
  }), createVendorDashboardRouter({ dashboardService, authenticate }));

  if (persistenceApproved) {
    managementRouter.use('/admin', createAdminProductRouter({
      adminProductService: createAdminProductService({ db, now, persistenceApproved, moderationApproved }),
      authenticate, mountModeration: moderationApproved,
    }));
    managementRouter.use('/vendor', createVendorProductRouter({
      service: createVendorProductService({
        db, now, persistenceApproved, publicationApproved,
        rentalInventoryApproved: approvals.rentalInventory === true, createInventoryRepository,
      }),
      authenticate, mountPublication: publicationApproved, mountInventory: approvals.purchaseInventory === true,
    }));
  }

  if (approvals.orderWorkflow === true) {
    const service = createOrderWorkflowService({ db, now,
      createInventoryRepository: approvals.orderConfirmation === true ? createInventoryRepository : undefined,
    });
    managementRouter.use('/admin', createOrderWorkflowRouter({ service, authenticate, role: 'ADMIN' }));
    managementRouter.use('/vendor', createOrderWorkflowRouter({ service, authenticate, role: 'VENDOR' }));
  }

  if (approvals.reviews === true) {
    const reviews = createReviewService({ db, now });
    managementRouter.get('/vendor/reviews', authenticate, requireRoles('VENDOR'), managementHandler(
      req => reviews.list(req.auth, req.query), 'Reviews retrieved successfully',
    ));
  }
  return { managementRouter };
}
