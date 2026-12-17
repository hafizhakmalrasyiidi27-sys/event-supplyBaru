import { isValidUtcTimestamp } from '../repositories/utc-timestamp.mjs';
import { hasRecognizedEvidenceCredentials } from './verification-evidence.mjs';

const VERIFICATION_STATUSES = new Set(['PENDING', 'VERIFIED', 'REJECTED', 'SUSPENDED']);
const ACCOUNT_STATUSES = new Set(['ACTIVE', 'SUSPENDED']);
const USER_ROLES = new Set(['ADMIN', 'VENDOR', 'STUDENT']);

function invalid(field) {
  throw new TypeError(`Invalid management row: ${field}`);
}

function record(value, field) {
  if (value === null || typeof value !== 'object') invalid(field);

  const prototype = Object.getPrototypeOf(value);
  if (prototype !== null && prototype !== Object.prototype) invalid(field);

  return value;
}

function positiveId(value, field) {
  if (!Number.isSafeInteger(value) || value <= 0) invalid(field);
  return value;
}

function requiredText(value, field) {
  if (typeof value !== 'string' || value.trim() === '') invalid(field);
  return value;
}

function nullableText(value, field) {
  if (value !== null && typeof value !== 'string') invalid(field);
  return value;
}

function normalizedProfileText(value, field) {
  const text = nullableText(value, field);
  return text === null ? null : text.trim() || null;
}

function enumValue(value, allowed, field) {
  if (!allowed.has(value)) invalid(field);
  return value;
}

function timestamp(value, field) {
  if (!isValidUtcTimestamp(value)) invalid(field);
  return value;
}

function readVerifiedAt(value) {
  return value === null ? null : timestamp(value, 'verifiedAt');
}

function readOwner(row) {
  const owner = record(row, 'owner');

  return {
    id: positiveId(owner.id, 'owner.id'),
    name: requiredText(owner.name, 'owner.name'),
    email: requiredText(owner.email, 'owner.email'),
    accountStatus: enumValue(owner.accountStatus, ACCOUNT_STATUSES, 'owner.accountStatus'),
  };
}

function readVendorManagementRow(value) {
  const row = record(value, 'vendor');
  const userId = positiveId(row.userId, 'userId');
  const ownerRow = row.owner;
  const owner = readOwner(ownerRow);
  if (owner.id !== userId) invalid('owner relationship');

  const ownerDetail = {
    ...owner,
    phone: nullableText(ownerRow.phone, 'owner.phone'),
    role: enumValue(ownerRow.role, USER_ROLES, 'owner.role'),
  };

  const verificationStatus = enumValue(
    row.verificationStatus,
    VERIFICATION_STATUSES,
    'verificationStatus'
  );
  const verifiedBy = row.verifiedBy === null ? null : positiveId(row.verifiedBy, 'verifiedBy');
  const verifiedAt = readVerifiedAt(row.verifiedAt);

  const evidence = row.verificationEvidence;
  const profile = {
    id: positiveId(row.id, 'id'),
    name: requiredText(row.name, 'name'),
    address: normalizedProfileText(row.address, 'address'),
    description: normalizedProfileText(row.description, 'description'),
    verificationStatus,
    verificationEvidence: evidence === null || hasRecognizedEvidenceCredentials(evidence)
      ? null
      : requiredText(evidence, 'verificationEvidence'),
    verifiedBy,
    verifiedAt,
  };

  return { profile, owner: ownerDetail };
}

export function mapVendorProfile(row) {
  return readVendorManagementRow(row).profile;
}

export function mapAdminVendorListItem(value) {
  const row = record(value, 'vendor list item');
  const verificationStatus = enumValue(
    row.verificationStatus,
    VERIFICATION_STATUSES,
    'verificationStatus'
  );

  return {
    id: positiveId(row.id, 'id'),
    name: requiredText(row.name, 'name'),
    verificationStatus,
    owner: readOwner(row.owner),
    verifiedAt: readVerifiedAt(row.verifiedAt),
  };
}

export function mapAdminVendorDetail(row) {
  const { profile, owner } = readVendorManagementRow(row);
  return { ...profile, owner };
}

export function mapAdminUserListItem(value) {
  const row = record(value, 'user list item');

  return {
    id: positiveId(row.id, 'id'),
    name: requiredText(row.name, 'name'),
    email: requiredText(row.email, 'email'),
    role: enumValue(row.role, USER_ROLES, 'role'),
    accountStatus: enumValue(row.accountStatus, ACCOUNT_STATUSES, 'accountStatus'),
    createdAt: timestamp(row.createdAt, 'createdAt'),
    lastLoginAt: row.lastLoginAt === null ? null : timestamp(row.lastLoginAt, 'lastLoginAt'),
  };
}

export function mapAdminUserDetail(row) {
  return {
    ...mapAdminUserListItem(row),
    phone: nullableText(row.phone, 'phone'),
  };
}