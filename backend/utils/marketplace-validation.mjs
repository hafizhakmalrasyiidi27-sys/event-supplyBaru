const LIST_KEYS = ['search', 'categoryId', 'vendorId', 'transactionType',
  'mechanism', 'sort', 'page', 'limit'];
const ESTIMATE_KEYS = ['qty', 'rentalStartDate', 'rentalEndDate'];
const TYPES = ['PURCHASE', 'RENTAL', 'SERVICE'];
const MECHANISMS = ['TIERED', 'RFQ'];
const SORTS = ['newest', 'price_asc', 'price_desc'];
const DAY_MS = 86400000;

function validateShape(input, allowed, errors, field = 'query') {
  if (input === null || typeof input !== 'object' ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(input))) {
    errors.push({ field, message: 'Expected an object' });
    return false;
  }

  if (Object.keys(input).some(key => !allowed.includes(key))) {
    errors.push({ field, message: 'Request contains unsupported fields' });
  }

  return true;
}

function result(data, errors) {
  return { data: errors.length ? null : data, errors };
}

function readInteger(input, field, errors, { required = false,
  max = Number.MAX_SAFE_INTEGER, fallback } = {}) {
  if (!Object.hasOwn(input, field)) {
    if (required) errors.push({ field, message: 'This field is required' });
    return fallback;
  }

  const raw = input[field];
  const value = typeof raw === 'string' ? Number(raw) : NaN;

  if (typeof raw !== 'string' || !/^[1-9][0-9]*$/.test(raw) ||
      !Number.isSafeInteger(value) || String(value) !== raw || value > max) {
    errors.push({ field, message: `Must be a positive integer up to ${max}` });
    return undefined;
  }

  return value;
}

function readEnum(input, field, allowed, errors, fallback) {
  if (!Object.hasOwn(input, field)) return fallback;

  if (typeof input[field] !== 'string' || !allowed.includes(input[field])) {
    errors.push({ field, message: 'Unsupported value' });
    return undefined;
  }

  return input[field];
}

function dateMillis(value) {
  if (typeof value !== 'string' || value.length !== 10 ||
      !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value) || value.startsWith('0000')) {
    return null;
  }

  const millis = Date.parse(`${value}T00:00:00.000Z`);

  if (!Number.isFinite(millis) ||
      new Date(millis).toISOString().slice(0, 10) !== value) return null;

  return millis;
}

function readDate(input, field, errors) {
  if (!Object.hasOwn(input, field)) return undefined;

  if (dateMillis(input[field]) === null) {
    errors.push({ field, message: 'Must be a valid YYYY-MM-DD date' });
    return undefined;
  }

  return input[field];
}

export function validateProductListQuery(query) {
  const errors = [];

  if (!validateShape(query, LIST_KEYS, errors)) return result(null, errors);

  const data = {};

  if (Object.hasOwn(query, 'search')) {
    const raw = query.search;
    const search = typeof raw === 'string' ? raw.trim() : '';

    if (typeof raw !== 'string' || /\p{Cc}/u.test(raw) ||
        !search || Array.from(search).length > 100) {
      errors.push({ field: 'search', message: 'Search must contain 1–100 characters without control characters' });
    } else data.search = search;
  }

  for (const field of ['categoryId', 'vendorId']) {
    const value = readInteger(query, field, errors);

    if (value !== undefined) data[field] = value;
  }

  const transactionType = readEnum(query, 'transactionType', TYPES, errors);
  const mechanism = readEnum(query, 'mechanism', MECHANISMS, errors);

  if (transactionType !== undefined) data.transactionType = transactionType;
  if (mechanism !== undefined) data.mechanism = mechanism;

  data.sort = readEnum(query, 'sort', SORTS, errors, 'newest');
  data.page = readInteger(query, 'page', errors, { max: 10000, fallback: 1 });
  data.limit = readInteger(query, 'limit', errors, { max: 100, fallback: 20 });

  return result(data, errors);
}

export function validateIdParams(params) {
  const errors = [];

  if (!validateShape(params, ['id'], errors, 'id')) return result(null, errors);

  return result({ id: readInteger(params, 'id', errors, { required: true }) }, errors);
}

export function validateEmptyQuery(query) {
  const errors = [];

  validateShape(query, [], errors);

  return result({}, errors);
}

export function validatePriceEstimateQuery(query) {
  const errors = [];

  if (!validateShape(query, ESTIMATE_KEYS, errors)) return result(null, errors);

  const data = { qty: readInteger(query, 'qty', errors, { required: true }) };

  for (const field of ['rentalStartDate', 'rentalEndDate']) {
    const value = readDate(query, field, errors);

    if (value !== undefined) data[field] = value;
  }

  return result(data, errors);
}

function wibDate(now) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);

  const part = type => parts.find(p => p.type === type).value;

  return `${part('year').padStart(4, '0')}-${part('month')}-${part('day')}`;
}

// Call after public product lookup. Direct callers may bypass HTTP date validation.
export function validateEstimateForProduct(query, product, { now = new Date() } = {}) {
  if (!TYPES.includes(product.transactionType) ||
      !Number.isSafeInteger(product.minOrder) || product.minOrder < 1) {
    throw new TypeError('Invalid internal product data');
  }

  const errors = [];
  const add = (field, message) => errors.push({ field, message });

  if (query.qty < product.minOrder) add('qty', 'Quantity is below minimum order');

  let rentalDays = null;

  if (product.transactionType === 'RENTAL') {
    const start = query.rentalStartDate;
    const end = query.rentalEndDate;
    const startMillis = dateMillis(start);
    const endMillis = dateMillis(end);

    if (start === undefined) add('rentalStartDate', 'Rental start date is required');
    else if (startMillis === null) add('rentalStartDate', 'Must be a valid YYYY-MM-DD date');
    if (end === undefined) add('rentalEndDate', 'Rental end date is required');
    else if (endMillis === null) add('rentalEndDate', 'Must be a valid YYYY-MM-DD date');

    if (startMillis !== null && start < wibDate(now)) {
      add('rentalStartDate', 'Rental start date cannot be in the past');
    }

    if (startMillis !== null && endMillis !== null) {
      if (endMillis <= startMillis) add('rentalEndDate', 'Rental end date must be after start date');
      else rentalDays = (endMillis - startMillis) / DAY_MS;
    }
  } else {
    for (const field of ['rentalStartDate', 'rentalEndDate']) {
      if (Object.hasOwn(query, field)) add(field, 'Only allowed for rental products');
    }
  }

  return result({ ...query, rentalDays }, errors);
}
