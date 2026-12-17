import { AppError } from './app-error.mjs';
import { hasRecognizedEvidenceCredentials } from './verification-evidence.mjs';

const PROFILE_FIELDS = [
  'name',
  'address',
  'description',
  'verificationEvidence',
];

const VERIFICATION_STATUSES = new Set([
  'PENDING',
  'VERIFIED',
  'REJECTED',
  'SUSPENDED',
]);

const ACCOUNT_STATUSES = new Set([
  'ACTIVE',
  'SUSPENDED',
]);

const USER_ROLES = new Set([
  'ADMIN',
  'VENDOR',
  'STUDENT',
]);

const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 20;
const MAX_PAGE = 10000;
const MAX_LIMIT = 100;

const POSITIVE_INTEGER = /^[1-9][0-9]*$/;
const CONTROL_CHARACTER = /\p{Cc}/u;

function addError(errors, field, message) {
  errors.push({ field, message });
}

function finish(data, errors) {
  return {
    data: errors.length === 0 ? data : null,
    errors,
  };
}

function isPlainObject(value) {
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value)
  ) {
    return false;
  }

  const prototype = Object.getPrototypeOf(value);

  return prototype === Object.prototype ||
    prototype === null;
}

function checkObject(input, allowed, errors, field) {
  if (!isPlainObject(input)) {
    addError(
      errors,
      field,
      `${field} must be an object`
    );

    return false;
  }

  for (const key of Object.keys(input)) {
    if (!allowed.includes(key)) {
      addError(errors, key, 'Unsupported field');
    }
  }

  return true;
}

function normalizeText(
  value,
  field,
  maxLength,
  errors,
  {
    nullable = false,
    multiline = false,
  } = {}
) {
  if (value === null && nullable) {
    return null;
  }

  if (typeof value !== 'string') {
    addError(errors, field, 'Must be a string');
    return undefined;
  }

  const controlCheck = multiline
    ? value.replace(/[\t\r\n]/g, '')
    : value;

  if (CONTROL_CHARACTER.test(controlCheck)) {
    addError(
      errors,
      field,
      'Contains unsupported control characters'
    );

    return undefined;
  }

  const normalized = value.trim();

  if (normalized.length === 0) {
    if (nullable) {
      return null;
    }

    addError(errors, field, 'Must not be empty');
    return undefined;
  }

  if ([...normalized].length > maxLength) {
    addError(
      errors,
      field,
      `Must not exceed ${maxLength} characters`
    );

    return undefined;
  }

  return normalized;
}

function readEnum(value, allowed, field, errors) {
  if (
    typeof value !== 'string' ||
    !allowed.has(value)
  ) {
    addError(
      errors,
      field,
      `Allowed values: ${[...allowed].join(', ')}`
    );

    return undefined;
  }

  return value;
}

function readPositiveInteger(
  value,
  field,
  errors,
  maximum = Number.MAX_SAFE_INTEGER
) {
  if (
    typeof value !== 'string' ||
    !POSITIVE_INTEGER.test(value)
  ) {
    addError(
      errors,
      field,
      'Must be a positive integer'
    );

    return undefined;
  }

  const parsed = Number(value);

  if (
    !Number.isSafeInteger(parsed) ||
    parsed > maximum
  ) {
    addError(
      errors,
      field,
      `Must be between 1 and ${maximum}`
    );

    return undefined;
  }

  return parsed;
}

export function validateVerificationEvidence(value) {
  const errors = [];
  const field = 'verificationEvidence';
  const evidence = normalizeText(value, field, 2000, errors, { multiline: true });

  if (hasRecognizedEvidenceCredentials(evidence)) {
    addError(errors, field, 'Must not contain credentials or access secrets');
  }

  return finish({ verificationEvidence: evidence }, errors);
}

function validateProfile(body, partial) {
  const errors = [];
  const data = {};

  if (!checkObject(
    body,
    PROFILE_FIELDS,
    errors,
    'body'
  )) {
    return finish(data, errors);
  }

  const fields = {
    name: {
      maxLength: 120,
    },

    address: {
      maxLength: 500,
      nullable: true,
      multiline: true,
    },

    description: {
      maxLength: 2000,
      nullable: true,
      multiline: true,
    },
  };

  if (partial && Object.keys(body).length === 0) {
    addError(
      errors,
      'body',
      'At least one profile field is required'
    );
  }

  for (const field of PROFILE_FIELDS) {
    if (!Object.hasOwn(body, field)) {
      if (!partial) {
        if (fields[field]?.nullable) {
          data[field] = null;
        } else {
          addError(errors, field, 'Field is required');
        }
      }

      continue;
    }

    if (field === 'verificationEvidence') {
      const evidence = validateVerificationEvidence(body[field]);
      errors.push(...evidence.errors);
      if (evidence.data) data[field] = evidence.data.verificationEvidence;
      continue;
    }

    const options = fields[field];
    data[field] = normalizeText(
      body[field],
      field,
      options.maxLength,
      errors,
      options
    );
  }

  return finish(data, errors);
}

export function validateCreateVendorProfile(body) {
  return validateProfile(body, false);
}

export function validateUpdateVendorProfile(body) {
  return validateProfile(body, true);
}

export function validateVendorResubmitBody(body) {
  const errors = [];

  checkObject(body, [], errors, 'body');

  return finish({}, errors);
}

function validateStatusBody(body, field, allowed) {
  const errors = [];
  const data = {};

  if (!checkObject(body, [field], errors, 'body')) {
    return finish(data, errors);
  }

  if (!Object.hasOwn(body, field)) {
    addError(errors, field, 'Field is required');
  } else {
    data[field] = readEnum(
      body[field],
      allowed,
      field,
      errors
    );
  }

  return finish(data, errors);
}

export function validateVerificationStatusBody(body) {
  return validateStatusBody(
    body,
    'verificationStatus',
    VERIFICATION_STATUSES
  );
}

export function validateAccountStatusBody(body) {
  return validateStatusBody(
    body,
    'accountStatus',
    ACCOUNT_STATUSES
  );
}

function validateListQuery(query, filterDefinitions) {
  const errors = [];
  const data = {
    page: DEFAULT_PAGE,
    limit: DEFAULT_LIMIT,
  };

  const allowed = [
    'search',
    'page',
    'limit',
    ...Object.keys(filterDefinitions),
  ];

  if (!checkObject(query, allowed, errors, 'query')) {
    return finish(data, errors);
  }

  if (Object.hasOwn(query, 'search')) {
    data.search = normalizeText(
      query.search,
      'search',
      100,
      errors
    );
  }

  if (Object.hasOwn(query, 'page')) {
    data.page = readPositiveInteger(
      query.page,
      'page',
      errors,
      MAX_PAGE
    );
  }

  if (Object.hasOwn(query, 'limit')) {
    data.limit = readPositiveInteger(
      query.limit,
      'limit',
      errors,
      MAX_LIMIT
    );
  }

  for (const [field, values] of Object.entries(
    filterDefinitions
  )) {
    if (Object.hasOwn(query, field)) {
      data[field] = readEnum(
        query[field],
        values,
        field,
        errors
      );
    }
  }

  return finish(data, errors);
}

export function validateAdminVendorListQuery(query) {
  return validateListQuery(query, {
    verificationStatus: VERIFICATION_STATUSES,
    accountStatus: ACCOUNT_STATUSES,
  });
}

export function validateAdminUserListQuery(query) {
  return validateListQuery(query, {
    role: USER_ROLES,
    accountStatus: ACCOUNT_STATUSES,
  });
}

export function validateManagementIdParams(params) {
  const errors = [];
  const data = {};

  if (!checkObject(params, ['id'], errors, 'params')) {
    return finish(data, errors);
  }

  data.id = readPositiveInteger(
    params.id,
    'id',
    errors
  );

  return finish(data, errors);
}

export function validateEmptyManagementQuery(query) {
  const errors = [];

  checkObject(query, [], errors, 'query');

  return finish({}, errors);
}

export function requireManagementValidation({ data, errors }, scope) {
  if (errors.length === 0) return data;
  const error = new AppError({ status: 400, publicCode: 'VALIDATION_ERROR', publicMessage: 'Validation failed' });
  error.errors = errors.map(item => item.message === 'Unsupported field' ? { ...item, field: scope } : item);
  throw error;
}
