import { createApp } from '../app.mjs';
import { createCategoriesRepository } from '../repositories/categories.mjs';
import { createProductsRepository } from '../repositories/products.mjs';
import { createInventoryRepository } from '../repositories/inventory.mjs';
import { hasProductManagementPersistence } from '../repositories/product-management.mjs';
import { createVendorsRepository } from '../repositories/vendors.mjs';
import { createAuthRouter } from '../routes/auth.routes.mjs';
import { createProcurementRouter } from '../routes/procurement.routes.mjs';
import { createMarketplaceService } from '../services/marketplace.service.mjs';
import { createOrderWorkflowService } from '../services/order-workflow.service.mjs';
import { createProcurementService } from '../services/procurement.service.mjs';
import { createReviewService } from '../services/review.service.mjs';
import { createAuthRuntime } from './auth-runtime.mjs';
import { createManagementRuntime } from './management-runtime.mjs';
import { createMarketplaceRuntime } from './marketplace-runtime.mjs';

export async function createApplicationRuntime({ db, approvals = {}, now = Date.now, av39Environment } = {}) {
  const version = db?.prepare('PRAGMA user_version').get().user_version;
  if (![2, 3].includes(version)) {
    throw new Error('Application runtime requires approved schema version 2 or 3');
  }
  const trigger = db.prepare("SELECT 1 FROM main.sqlite_schema WHERE type='trigger' AND name=?");
  const productSchema = version === 3 && hasProductManagementPersistence(db) && [
    'trg_products_moderation_insert_guard', 'trg_products_moderation_update_guard', 'trg_products_tier_moq_guard',
    'trg_price_tiers_insert_guard', 'trg_price_tiers_update_guard', 'trg_price_tiers_published_insert_guard',
    'trg_price_tiers_published_update_guard', 'trg_price_tiers_published_delete_guard',
  ].every(name => trigger.get(name));
  if (version === 3 && !productSchema) throw new Error('Incomplete schema version 3 product safeguards');
  const inventoryApproved = productSchema && approvals.inventory === true;
  const productPersistence = productSchema && approvals.productPersistence === true;
  const auth = await createAuthRuntime({ db, now });
  const { authenticate } = auth;
  const marketplace = approvals.marketplace === true ? createMarketplaceRuntime({
    db, createProductsRepository, createCategoriesRepository, createVendorsRepository, clock: () => new Date(now()),
  }) : undefined;
  const { managementRouter } = createManagementRuntime({ db, authenticate, now, av39Environment,
    createInventoryRepository: inventoryApproved ? createInventoryRepository : undefined, approvals: {
    orderWorkflow: approvals.orderWorkflow === true,
    reviews: approvals.reviews === true,
    orderReporting: approvals.orderReporting === true,
    completionHistory: approvals.completionHistory === true,
    vendorVerification: approvals.vendorVerification === true,
    productPersistence,
    marketplaceVisibility: productPersistence && approvals.marketplace === true,
    productPublication: productPersistence && approvals.productPublication === true,
    productModeration: productPersistence && approvals.productModeration === true,
    rentalInventory: inventoryApproved,
    purchaseInventory: inventoryApproved,
    orderConfirmation: inventoryApproved && approvals.orderConfirmation === true,
  } });
  const procurementRouter = approvals.procurement === true ? createProcurementRouter({
    authenticate,
    service: createProcurementService({
      db, now, marketplaceApproved: marketplace !== undefined, createProductsRepository, createMarketplaceService,
    }),
    orderWorkflow: approvals.orderWorkflow === true ? createOrderWorkflowService({ db, now }) : undefined,
    reviews: approvals.reviews === true ? createReviewService({ db, now }) : undefined,
  }) : undefined;
  return createApp({ db, authRouter: createAuthRouter(auth), marketplaceRouter: marketplace?.marketplaceRouter,
    managementRouter, procurementRouter });
}
