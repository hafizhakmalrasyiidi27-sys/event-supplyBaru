import { createTransactionRunner } from '../database/transaction.mjs';
import { createDashboardRepository } from '../repositories/dashboard.mjs';
import { AppError } from '../utils/app-error.mjs';
import { mapAdminDashboard, mapVendorDashboard } from '../utils/dashboard-mapper.mjs';
import { validateDashboardQuery } from '../utils/dashboard-validation.mjs';
import { createTransactionalAuthorization } from './transactional-authorization.mjs';

export function createDashboardService({ db, now = Date.now, capabilities } = {}) {
  const authorize = createTransactionalAuthorization({ db, now });
  const transact = createTransactionRunner(db);
  const dashboard = createDashboardRepository(db, capabilities);

  function overview(role, auth, query, read) {
    try {
      return transact(() => {
        const { userId } = authorize(auth, role);
        const { data, errors } = validateDashboardQuery(query);
        if (errors.length) {
          const error = new AppError({ status: 400, publicCode: 'VALIDATION_ERROR', publicMessage: 'Validation failed' });
          error.errors = errors;
          throw error;
        }
        return read(userId, data);
      });
    } catch (error) {
      if (error instanceof AppError) throw error;
      if (error?.code === 'ERR_SQLITE_ERROR' && (error.errcode & 255) === 5) throw new AppError({ status: 503 });
      throw new AppError();
    }
  }

  function getAdminOverview(auth, query = {}) {
    return overview('ADMIN', auth, query, (_userId, { period, start, end }) => mapAdminDashboard({
      period, accounts: dashboard.accounts(), stores: dashboard.stores(), products: dashboard.products(null),
      orders: dashboard.orders({ vendor: null, start, end }), activity: dashboard.recentActivity(),
    }));
  }

  function getVendorOverview(auth, query = {}) {
    return overview('VENDOR', auth, query, (userId, { period, start, end }) => {
      const store = dashboard.findOwnStore(userId);
      if (!store) throw new AppError({ status: 404, publicCode: 'VENDOR_PROFILE_NOT_FOUND', publicMessage: 'Vendor profile not found' });
      return mapVendorDashboard({
        period, store, products: dashboard.products(store.id), orders: dashboard.orders({ vendor: store.id, start, end, now: new Date(now()).toISOString() }),
      });
    });
  }

  return { getAdminOverview, getVendorOverview };
}
