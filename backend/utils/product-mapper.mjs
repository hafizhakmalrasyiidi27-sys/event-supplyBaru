    function requireRow(row) {
  if (row === null || typeof row !== 'object' || Array.isArray(row)) {
    throw new TypeError('Invalid internal marketplace row');
  }
}

function text(value, nullable = false) {
  if (nullable && value === null) return null;
  if (typeof value !== 'string') throw new TypeError('Invalid internal text');
  return value;
}

function integer(value, min = 0, nullable = false) {
  if (nullable && value === null) return null;

  if (!Number.isSafeInteger(value) || value < min) {
    throw new TypeError('Invalid internal integer');
  }

  return value;
}

function enumValue(value, allowed) {
  if (!allowed.includes(value)) {
    throw new TypeError('Invalid internal enum');
  }

  return value;
}

export function mapCategory(row) {
  requireRow(row);

  return {
    id: integer(row.id, 1),
    name: text(row.name),
    description: text(row.description, true),
  };
}

export function mapPublicVendor(row) {
  requireRow(row);

  return {
    id: integer(row.id, 1),
    name: text(row.name),
    address: null,
    description: text(row.description, true),
    verificationStatus: enumValue(
      row.verificationStatus, ['VERIFIED']
    ),
  };
}

export function mapPriceTier(row) {
  requireRow(row);

  const minQty = integer(row.minQty, 1);
  const maxQty = integer(row.maxQty, minQty, true);

  return {
    minQty,
    maxQty,
    unitPrice: integer(row.unitPrice),
  };
}

export function mapProductSummary(row) {
  requireRow(row);

  const transactionType = enumValue(
    row.transactionType,
    ['PURCHASE', 'RENTAL', 'SERVICE']
  );

  const stock = transactionType === 'SERVICE'
    ? enumValue(row.stock, [null])
    : integer(row.stock);

  const rentalPriceUnit = enumValue(
    row.rentalPriceUnit,
    transactionType === 'RENTAL' ? ['DAY'] : [null]
  );

  return {
    id: integer(row.id, 1),
    name: text(row.name),

    category: {
      id: integer(row.categoryId, 1),
      name: text(row.categoryName),
    },

    vendor: {
      id: integer(row.vendorId, 1),
      name: text(row.vendorName),
      verificationStatus: enumValue(
        row.verificationStatus, ['VERIFIED']
      ),
    },

    transactionType,
    mechanism: enumValue(row.mechanism, ['TIERED', 'RFQ']),
    unit: text(row.unit),
    minOrder: integer(row.minOrder, 1),
    startingPrice: integer(row.startingPrice, 0, true),
    stock,
    rentalPriceUnit,
  };
}

export function mapProductDetail(row, tiers) {
  const summary = mapProductSummary(row);

  if (!Array.isArray(tiers)) {
    throw new TypeError('Invalid internal tier list');
  }

  return {
    ...summary,
    description: text(row.description, true),
    priceTiers: summary.mechanism === 'RFQ'
      ? []
      : tiers.map(mapPriceTier),
  };
}
