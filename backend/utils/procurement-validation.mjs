export const isProcurementInteger = (value, min = 1) => Number.isSafeInteger(value) && value >= min;

const metadata = ['eventName', 'organization', 'eventDate', 'location', 'budgetIdr'];
const itemFields = ['qty', 'customSpecification', 'rentalStartDate', 'rentalEndDate', 'serviceScheduledAt'];

export function isCalendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value) || value.startsWith('0000')) return false;
  const time = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

function parse(input, allowed, scope, read) {
  const errors = [];
  const add = (field, message) => errors.push({ field, message });
  const data = {};
  if (input === null || typeof input !== 'object' ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(input))) {
    add(scope, 'Must be an object');
  } else {
    if (Reflect.ownKeys(input).some(key => !allowed.includes(key))) add(scope, 'Unsupported field');
    read(input, data, add);
  }
  return { data: errors.length ? null : data, errors };
}

function text(value, multiline) {
  if (typeof value !== 'string') return undefined;
  const checked = multiline ? value.replace(/[\r\n\t]/g, '') : value;
  return /\p{Cc}/u.test(checked) ? undefined : value.trim();
}

export function validateProcurementListBody(body, create) {
  return parse(body, metadata, 'body', (input, data, add) => {
    if (create && !Object.hasOwn(input, 'eventName')) add('eventName', 'Field is required');
    if (!create && Object.keys(input).length === 0) add('body', 'At least one field is required');
    for (const key of metadata) {
      if (!Object.hasOwn(input, key)) continue;
      const value = input[key];
      if (key === 'eventName') {
        const name = text(value, false);
        if (!name) add(key, 'Must be a nonempty string');
        else data[key] = name;
      } else if (value === null) {
        data[key] = null;
      } else if (key === 'eventDate') {
        if (!isCalendarDate(value)) add(key, 'Use a calendar date in YYYY-MM-DD format');
        else data[key] = value;
      } else if (key === 'budgetIdr') {
        if (!isProcurementInteger(value, 0)) add(key, 'Must be a nonnegative safe integer IDR amount');
        else data[key] = value;
      } else {
        const normalized = text(value, false);
        if (normalized === undefined) add(key, 'Must be a string or null');
        else data[key] = normalized || null;
      }
    }
  });
}

export function validateProcurementItemBody(body, create) {
  return parse(body, create ? ['productId', ...itemFields] : itemFields, 'body', (input, data, add) => {
    if (!create && Object.keys(input).length === 0) add('body', 'At least one field is required');
    for (const key of create ? ['productId', ...itemFields] : itemFields) {
      if (!Object.hasOwn(input, key)) {
        if (create && ['productId', 'qty'].includes(key)) add(key, 'Field is required');
        continue;
      }
      const value = input[key];
      if (key === 'qty' || key === 'productId') {
        if (!isProcurementInteger(value)) add(key, 'Must be a positive safe integer');
        else data[key] = value;
      } else if (key === 'customSpecification') {
        const normalized = value === null ? null : text(value, true);
        if (normalized === undefined) add(key, 'Must be a string or null');
        else data[key] = normalized || null;
      } else if (value !== null && typeof value !== 'string') {
        add(key, 'Must be a string or null');
      } else {
        data[key] = value;
      }
    }
  });
}

function decimal(value) {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) return null;
  const id = Number(value);
  return isProcurementInteger(id) ? id : null;
}

export function validateProcurementParams(params, item = false) {
  const keys = item ? ['listId', 'itemId'] : ['listId'];
  return parse(params, keys, 'params', (input, data, add) => {
    for (const key of keys) {
      const value = Object.hasOwn(input, key) ? decimal(input[key]) : null;
      if (value === null) add(key, 'Must be a positive decimal identifier');
      else data[key] = value;
    }
  });
}

export function validateProcurementQuery(query, collection = false) {
  return parse(query, collection ? ['page', 'limit'] : [], 'query', (input, data, add) => {
    if (!collection) return;
    for (const [key, fallback, max] of [['page', 1, 10000], ['limit', 20, 100]]) {
      const value = Object.hasOwn(input, key) ? decimal(input[key]) : fallback;
      if (value === null || value > max) add(key, 'Invalid pagination parameter');
      else data[key] = value;
    }
  });
}


export function validateCheckoutBody(body) {
  return parse(body, [], 'body', () => {});
}

export function validateStudentOrderParams(params) {
  return parse(params, ['orderId'], 'params', (input, data, add) => {
    const value = Object.hasOwn(input, 'orderId') ? decimal(input.orderId) : null;
    if (value === null) add('orderId', 'Must be a positive decimal identifier');
    else data.orderId = value;
  });
}
