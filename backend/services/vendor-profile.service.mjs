import { createTransactionRunner } from '../database/transaction.mjs';
import { createActivityLogsRepository } from '../repositories/activity-logs.mjs';
import { createVendorManagementRepository } from '../repositories/vendor-management.mjs';
import { AppError } from '../utils/app-error.mjs';
import { mapVendorProfile } from '../utils/management-mapper.mjs';
import {
  requireManagementValidation,
  validateCreateVendorProfile,
  validateEmptyManagementQuery,
  validateUpdateVendorProfile,
  validateVendorResubmitBody,
  validateVerificationEvidence,
} from '../utils/management-validation.mjs';
import { createTransactionalAuthorization } from './transactional-authorization.mjs';

const PROFILE_NOT_FOUND = 'VENDOR_PROFILE_NOT_FOUND';
const PROFILE_ALREADY_EXISTS = 'VENDOR_PROFILE_ALREADY_EXISTS';
const PENDING_APPROVAL = { verificationStatus: 'PENDING', verifiedBy: null, verifiedAt: null };
const MATERIAL_FIELDS = ['name', 'address', 'verificationEvidence'];
const NULLABLE_TEXT_FIELDS = new Set(['address', 'description']);

function vendorError(status, publicCode, publicMessage) {
  return new AppError({ status, publicCode, publicMessage });
}

function normalizedStoredValue(field, value) {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed === '' && NULLABLE_TEXT_FIELDS.has(field) ? null : trimmed;
}

function verifyOwner(row, userId) {
  if (!row || row.userId !== userId || row.owner?.id !== userId ||
      !Number.isSafeInteger(row.id) || row.id <= 0) {
    throw new AppError();
  }
}

export function createVendorProfileService({ db, now = Date.now } = {}) {
  const authorizeActor = createTransactionalAuthorization({ db, now });
  const runInTransaction = createTransactionRunner(db);
  const vendors = createVendorManagementRepository(db);
  const activityLogs = createActivityLogsRepository(db);

  function asVendor(auth, operation) {
    try {
      return runInTransaction(() => {
        const actor = authorizeActor(auth, 'VENDOR');
        return operation(actor.userId);
      });
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError();
    }
  }

  function ownedProfile(userId) {
    const row = vendors.findByOwnerId(userId);
    if (row === null) throw vendorError(404, PROFILE_NOT_FOUND, 'Vendor profile not found');
    verifyOwner(row, userId);
    return row;
  }

  function savedProfile(userId, id, expected) {
    const row = vendors.findByOwnerId(userId);
    verifyOwner(row, userId);
    if (row.id !== id || Object.entries(expected).some(([field, value]) => row[field] !== value)) {
      throw new AppError();
    }
    return mapVendorProfile(row);
  }

  function audit(userId, action) {
    activityLogs.createActivityLog({
      actorId: userId,
      targetUserId: userId,
      action,
      result: 'SUCCESS',
    });
  }

  function getOwnProfile(auth, query = {}) {
    return asVendor(auth, userId => {
      requireManagementValidation(validateEmptyManagementQuery(query), 'query');
      return mapVendorProfile(ownedProfile(userId));
    });
  }

  function createOwnProfile(auth, body, query = {}) {
    return asVendor(auth, userId => {
      requireManagementValidation(validateEmptyManagementQuery(query), 'query');
      const data = requireManagementValidation(validateCreateVendorProfile(body), 'body');
      let created;
      try {
        created = vendors.createProfile(userId, data);
      } catch (error) {
        if (error?.code === PROFILE_ALREADY_EXISTS) {
          throw vendorError(409, PROFILE_ALREADY_EXISTS, 'Vendor profile already exists');
        }
        throw error;
      }

      verifyOwner(created, userId);
      audit(userId, 'VENDOR_PROFILE_CREATED');
      return savedProfile(userId, created.id, { ...data, ...PENDING_APPROVAL });
    });
  }

  function updateOwnProfile(auth, body, query = {}) {
    return asVendor(auth, userId => {
      requireManagementValidation(validateEmptyManagementQuery(query), 'query');
      const data = requireManagementValidation(validateUpdateVendorProfile(body), 'body');
      const current = ownedProfile(userId);
      const changes = Object.fromEntries(
        Object.entries(data).filter(([field, value]) => value !== normalizedStoredValue(field, current[field]))
      );
      if (Object.keys(changes).length === 0) return mapVendorProfile(current);

      const requiresReview = current.verificationStatus === 'VERIFIED' &&
        MATERIAL_FIELDS.some(field => Object.hasOwn(changes, field));
      const approval = requiresReview ? PENDING_APPROVAL : {
        verificationStatus: current.verificationStatus,
        verifiedBy: current.verifiedBy,
        verifiedAt: current.verifiedAt,
      };

      const updates = requiresReview ? { ...changes, ...approval } : changes;
      if (vendors.updateProfile(current.id, updates) !== 1) throw new AppError();
      audit(userId, 'VENDOR_PROFILE_UPDATED');
      if (requiresReview) audit(userId, 'VENDOR_VERIFICATION_REVIEW_REQUIRED');
      return savedProfile(userId, current.id, { ...changes, ...approval });
    });
  }

  function resubmitOwnProfile(auth, body, query = {}) {
    return asVendor(auth, userId => {
      requireManagementValidation(validateEmptyManagementQuery(query), 'query');
      requireManagementValidation(validateVendorResubmitBody(body), 'body');
      const current = ownedProfile(userId);
      if (current.verificationStatus !== 'REJECTED') {
        throw vendorError(409, 'INVALID_VERIFICATION_TRANSITION', 'Invalid verification transition');
      }

      const evidence = validateVerificationEvidence(current.verificationEvidence);
      if (evidence.errors.length > 0) {
        throw vendorError(409, 'VERIFICATION_EVIDENCE_REQUIRED', 'Valid verification evidence is required');
      }

      const affected = vendors.updateVerification(current.id, {
        expectedStatus: 'REJECTED',
        ...PENDING_APPROVAL,
      });
      if (affected !== 1) {
        throw vendorError(409, 'INVALID_VERIFICATION_TRANSITION', 'Invalid verification transition');
      }

      audit(userId, 'VENDOR_PROFILE_RESUBMITTED');
      return savedProfile(userId, current.id, {
        ...PENDING_APPROVAL,
        verificationEvidence: current.verificationEvidence,
      });
    });
  }

  return { getOwnProfile, createOwnProfile, updateOwnProfile, resubmitOwnProfile };
}
