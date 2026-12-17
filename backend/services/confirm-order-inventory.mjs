import { AppError } from '../utils/app-error.mjs';

const wibDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit',
});

function conflict(publicCode, publicMessage) {
  throw new AppError({ status: 409, publicCode, publicMessage });
}

export function applyConfirmationInventory({ inventory, products, order, items, instant }) {
  const groups = new Map();
  const today = wibDate.format(instant);
  for (const item of items) {
    const product = products.findPublicById(item.productId);
    if (!product || product.vendorId !== order.vendorId || product.transactionType !== item.transactionType) {
      conflict('ORDER_PRODUCT_UNAVAILABLE', 'Order product is no longer available');
    }
    const group = groups.get(item.productId) ?? { product, items: [], qty: 0n };
    group.items.push(item);
    group.qty += BigInt(item.qty);
    groups.set(item.productId, group);
    if ((item.transactionType === 'RENTAL' && item.rentalStartDate < today) ||
        (item.transactionType === 'SERVICE' && Date.parse(item.serviceScheduledAt) < instant)) {
      conflict('ORDER_SCHEDULE_UNAVAILABLE', 'Order schedule has passed');
    }
  }
  const purchases = [];
  for (const { product, items: lines, qty } of groups.values()) {
    const scope = { vendorId: order.vendorId, productId: product.id };
    if (product.transactionType === 'PURCHASE') {
      const stored = inventory.findByVendorAndProduct(scope);
      if (!stored || qty > BigInt(Number.MAX_SAFE_INTEGER) || qty > BigInt(stored.stock)) {
        conflict('INSUFFICIENT_STOCK', 'Purchase stock is insufficient');
      }
      purchases.push({ scope, lines, qty: Number(qty), remaining: stored.stock - Number(qty) });
    } else if (product.transactionType === 'RENTAL') {
      const assessment = inventory.assessRental({ ...scope, candidates: lines.map(line => ({
        startDate: line.rentalStartDate, endDate: line.rentalEndDate, qty: line.qty,
      })) });
      if (assessment?.fits !== true) conflict('RENTAL_CAPACITY_CONFLICT', 'Rental capacity is insufficient');
    }
  }
  for (const { scope, lines, qty } of purchases) {
    if (inventory.decrementPurchaseStock({ ...scope, qty }) !== 1) throw new Error('Purchase inventory write failed');
    for (const item of lines) {
      if (inventory.markPurchaseItemDeducted({
        ...scope, orderId: order.id, orderItemId: item.id, expectedQty: item.qty,
      }) !== 1) throw new Error('Order item stock write failed');
    }
  }
  return () => {
    for (const { scope, remaining } of purchases) {
      if (inventory.findByVendorAndProduct(scope)?.stock !== remaining) throw new Error('Inventory reread mismatch');
    }
  };
}
