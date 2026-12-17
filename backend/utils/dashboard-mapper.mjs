import { MODERATION_STATES, isProductInteger } from './product-management-validation.mjs';
import { isValidUtcTimestamp } from '../repositories/utc-timestamp.mjs';

const ROLES = ['ADMIN', 'VENDOR', 'STUDENT'];
const ACCOUNTS = ['ACTIVE', 'SUSPENDED'];
const STORES = ['PENDING', 'VERIFIED', 'REJECTED', 'SUSPENDED'];
const ORDERS = ['PENDING', 'WAITING_QUOTE', 'CONFIRMED', 'PROCESSING', 'COMPLETED', 'REJECTED', 'CANCELLED'];

function safe(value) {
  if (typeof value !== 'bigint' || value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new RangeError('Dashboard aggregate outside safe integer range');
  }
  return Number(value);
}

function distribution(rows, keys, field = 'status') {
  const byStatus = Object.fromEntries(keys.map(key => [key, 0n]));
  let total = 0n;
  for (const row of rows) {
    const key = row[field];
    if (!Object.hasOwn(byStatus, key)) throw new TypeError('Unexpected dashboard status');
    byStatus[key] += row.count;
    total += row.count;
  }
  return { total: safe(total), counts: Object.fromEntries(Object.entries(byStatus).map(([key, value]) => [key, safe(value)])) };
}

function metrics(products, orders) {
  const financials = orders.financials;
  let completed = null;
  if (financials && financials.incomplete === 0n) {
    const { count, total } = financials;
    completed = {
      count: safe(count), gmvIdr: safe(total),
      aovIdr: count === 0n ? null : safe((2n * total + count) / (2n * count)),
    };
  }
  const byStatus = orders.statuses && !orders.statuses.some(row => row.status === null)
    ? distribution(orders.statuses, ORDERS) : null;
  return {
    products: {
      total: safe(products.total), published: safe(products.published),
      byModerationStatus: products.moderation === null ? null : distribution(products.moderation, MODERATION_STATES).counts,
      marketplaceVisible: products.visible === null ? null : safe(products.visible),
    },
    orders: byStatus === null ? null : { total: byStatus.total, byStatus: byStatus.counts },
    completed,
  };
}

function eventId(id, createdAt) {
  if (!isProductInteger(id) || !isValidUtcTimestamp(createdAt)) throw new TypeError('Invalid dashboard event');
  return id;
}

export function mapAdminDashboard({ accounts, stores, products, orders, activity, period }) {
  const roles = distribution(accounts, ROLES, 'role');
  const storeCounts = distribution(stores, STORES);
  return {
    period,
    accounts: { total: roles.total, byRole: roles.counts, byAccountStatus: distribution(accounts, ACCOUNTS).counts },
    stores: { total: storeCounts.total, byVerificationStatus: storeCounts.counts },
    ...metrics(products, orders),
    recentActivity: activity.map(({ id, action, result, createdAt }) => ({ id: eventId(id, createdAt), action, result, createdAt })),
  };
}

export function mapVendorDashboard({ store, products, orders, period }) {
  if (!isProductInteger(store.id) || !STORES.includes(store.verificationStatus) || store.accountStatus !== 'ACTIVE') {
    throw new TypeError('Invalid dashboard store');
  }
  const overview = metrics(products, orders);
  return {
    period,
    store: { id: store.id, verificationStatus: store.verificationStatus, accountStatus: store.accountStatus },
    ...overview,
    rfqRequiringAction: orders.rfqRequiringAction == null || overview.orders === null ? null : safe(orders.rfqRequiringAction),
    recentOrders: overview.orders === null ? null : orders.recent.map(({ id, status, createdAt }) => ({
      id: eventId(id, createdAt), status, createdAt,
    })),
  };
}
