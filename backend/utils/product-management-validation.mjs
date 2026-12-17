export const PRODUCT_TYPES = Object.freeze(['PURCHASE', 'RENTAL', 'SERVICE']);
export const PRICING_MECHANISMS = Object.freeze(['TIERED', 'RFQ']);
export const MODERATION_STATES = Object.freeze(['UNLOCKED', 'LOCKED', 'REVIEW_REQUIRED']);
const CORE = ['name', 'description', 'categoryId', 'mechanism', 'minOrder', 'rfqStartingPrice', 'stock'];
const has = (data, key) => Object.hasOwn(data, key);
export const isProductInteger = (value, min = 1) => Number.isSafeInteger(value) && value >= min;

function text(value, max, multiline = false) {
  if (typeof value !== 'string') return undefined;
  const checked = multiline ? value.replace(/[\r\n\t]/g, '') : value;
  const trimmed = value.trim();
  if (/\p{Cc}/u.test(checked) || [...trimmed].length > max) return undefined;
  return trimmed;
}

function decimal(value, max = Number.MAX_SAFE_INTEGER) {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) return undefined;
  const number = Number(value);
  return isProductInteger(number) && number <= max ? number : undefined;
}

function validate(input, keys, field, parse) {
  const errors = [];
  const add = (name, message) => errors.push({ field: name, message });
  const data = {};
  if (input === null || typeof input !== 'object' ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(input))) {
    add(field, 'Must be an object');
  } else {
    if (Reflect.ownKeys(input).some(key => !keys.includes(key))) add(field, 'Unsupported field');
    parse(input, data, add);
  }
  return { data: errors.length === 0 ? data : null, errors };
}

export function validateProductWrite(body, { create = false } = {}) {
  const keys = create ? [...CORE, 'unit', 'transactionType'] : [...CORE, 'expectedCapacity'];
  return validate(body, keys, 'body', (input, data, add) => {
    if (!create && Object.keys(input).length === 0) add('body', 'At least one field is required');
    const specs = [
      ['name', true, value => text(value, 120) || undefined],
      ['description', false, value => value === null ? null : (text(value, 2000, true) ?? undefined)],
      ['categoryId', true, value => isProductInteger(value) ? value : undefined],
      ['mechanism', true, value => PRICING_MECHANISMS.includes(value) ? value : undefined],
      ['minOrder', true, value => isProductInteger(value) ? value : undefined],
      ['rfqStartingPrice', false, value => value === null || isProductInteger(value, 0) ? value : undefined],
      ['stock', false, value => isProductInteger(value, 0) ? value : undefined],
    ];
    if (create) specs.push(
      ['unit', true, value => text(value, 40) || undefined],
      ['transactionType', true, value => PRODUCT_TYPES.includes(value) ? value : undefined],
    );
    for (const [key, required, parse] of specs) {
      if (!has(input, key)) {
        if (create && required) add(key, 'Field is required');
        continue;
      }
      const value = parse(input[key]);
      if (value === undefined) add(key, 'Invalid value');
      else data[key] = key === 'description' && value === '' ? null : value;
    }
    if (!create && (has(input, 'stock') || has(input, 'expectedCapacity'))) {
      if (!has(input, 'stock')) add('stock', 'Capacity is required with expectedCapacity');
      if (!has(input, 'expectedCapacity') || !isProductInteger(input.expectedCapacity, 0)) {
        add('expectedCapacity', 'Expected capacity must be a nonnegative safe integer');
      } else {
        data.expectedCapacity = input.expectedCapacity;
      }
    }
    if (has(input, 'rfqStartingPrice') && data.mechanism === 'TIERED') {
      add('rfqStartingPrice', 'Only RFQ accepts a starting price hint');
    }
    if (create && has(input, 'stock') && data.transactionType === 'SERVICE') {
      add('stock', 'Service products do not have stock');
    }
  });
}

function validateProductListFilters(query, adminFilters = {}) {
  const parsers = {
    search: value => text(value, 100) || undefined,
    categoryId: value => decimal(value),
    transactionType: value => PRODUCT_TYPES.includes(value) ? value : undefined,
    mechanism: value => PRICING_MECHANISMS.includes(value) ? value : undefined,
    moderationStatus: value => MODERATION_STATES.includes(value) ? value : undefined,
    isPublished: value => ['true', 'false'].includes(value) ? value === 'true' : undefined,
    page: value => decimal(value, 10000),
    limit: value => decimal(value, 100),
    ...adminFilters,
  };
  return validate(query, Object.keys(parsers), 'query', (input, data, add) => {
    Object.assign(data, { page: 1, limit: 20 });
    for (const [key, parse] of Object.entries(parsers)) {
      if (!has(input, key)) continue;
      const value = parse(input[key]);
      if (value === undefined) add(key, 'Invalid query parameter');
      else data[key] = value;
    }
  });
}

export function validateProductList(query) {
  return validateProductListFilters(query);
}

export function validateAdminProductList(query) {
  return validateProductListFilters(query, {
    vendorId: value => decimal(value),
    accountStatus: value => ['ACTIVE', 'SUSPENDED'].includes(value) ? value : undefined,
    verificationStatus: value => ['PENDING', 'REJECTED', 'VERIFIED', 'SUSPENDED'].includes(value) ? value : undefined,
  });
}

export function validateProductModeration(body) {
  return validate(body, ['locked'], 'body', (input, data, add) => {
    if (!has(input, 'locked') || typeof input.locked !== 'boolean') add('locked', 'Must be a boolean');
    else data.locked = input.locked;
  });
}

export function validateProductTarget(params, query) {
  const target = validate(params, ['id'], 'params', (input, data, add) => {
    data.id = has(input, 'id') ? decimal(input.id) : undefined;
    if (data.id === undefined) add('id', 'Must be a positive decimal identifier');
  });
  return target.errors.length ? target : validateProductEmptyQuery(query, target.data);
}

export function validateProductEmptyQuery(query, target = {}) {
  return validate(query, [], 'query', (_input, data) => Object.assign(data, target));
}

export function validateProductPublication(body) {
  return validate(body, ['isPublished'], 'body', (input, data, add) => {
    if (!has(input, 'isPublished') || typeof input.isPublished !== 'boolean') add('isPublished', 'Must be a boolean');
    else data.isPublished = input.isPublished;
  });
}

export function isPriceTier(tier) {
  return tier && isProductInteger(tier.minQty) && isProductInteger(tier.unitPrice, 0) &&
    (tier.maxQty === null || (isProductInteger(tier.maxQty) && tier.maxQty >= tier.minQty));
}

export function validatePriceTierReplacement(body, minOrder = 1) {
  return validate(body, ['priceTiers'], 'body', (input, data, add) => {
    if (!has(input, 'priceTiers') || !Array.isArray(input.priceTiers) || input.priceTiers.length > 50) {
      add('priceTiers', 'Must be an array of at most 50 tiers');
      return;
    }
    const tiers = [];
    for (const [index, tier] of input.priceTiers.entries()) {
      const result = validate(tier, ['minQty', 'maxQty', 'unitPrice'], `priceTiers[${index}]`, (item, normalized, fail) => {
        if (!has(item, 'minQty') || !isProductInteger(item.minQty, minOrder)) fail(`priceTiers[${index}].minQty`, 'Must be a safe integer at or above the minimum order');
        if (!has(item, 'maxQty') || (item.maxQty !== null && (!isProductInteger(item.maxQty) || item.maxQty < item.minQty))) {
          fail(`priceTiers[${index}].maxQty`, 'Must be null or a safe integer at or above minQty');
        }
        if (!has(item, 'unitPrice') || !isProductInteger(item.unitPrice, 0)) fail(`priceTiers[${index}].unitPrice`, 'Must be a nonnegative safe integer IDR amount');
        Object.assign(normalized, { minQty: item.minQty, maxQty: item.maxQty, unitPrice: item.unitPrice });
      });
      for (const error of result.errors) add(error.field, error.message);
      if (result.data) tiers.push({ index, ...result.data });
    }
    tiers.sort((a, b) => a.minQty - b.minQty);
    for (let index = 1; index < tiers.length; index++) {
      const previous = tiers[index - 1];
      const current = tiers[index];
      if (previous.maxQty === null || current.minQty <= previous.maxQty) {
        add(`priceTiers[${current.index}].minQty`, 'Tier overlaps a previous range');
      }
    }
    data.priceTiers = tiers.map(({ minQty, maxQty, unitPrice }) => ({ minQty, maxQty, unitPrice }));
  });
}

export function hasCompletePricing(tiers, minOrder) {
  return tiers.length > 0 && tiers.length <= 50 && tiers[0].minQty === minOrder &&
    tiers.at(-1).maxQty === null && tiers.every((tier, index) => {
      if (!isPriceTier(tier)) return false;
      if (index === 0) return true;
      const previousMax = tiers[index - 1].maxQty;
      return previousMax !== null && tier.minQty - previousMax === 1;
    });
}

export function tierStartingPrice(tiers) {
  return tiers.reduce((minimum, tier) => minimum === null ? tier.unitPrice : Math.min(minimum, tier.unitPrice), null);
}

export function isStoredProductPricingValid(row, tiers) {
  if (row.startingPrice !== null && !isProductInteger(row.startingPrice, 0)) return false;
  if (row.mechanism !== 'TIERED') return true;
  return isProductInteger(row.minOrder) &&
    validatePriceTierReplacement({ priceTiers: tiers }, row.minOrder).errors.length === 0 &&
    row.startingPrice === tierStartingPrice(tiers) &&
    (row.isActive === 0 || hasCompletePricing(tiers, row.minOrder));
}
