import { createTransactionRunner } from '../database/transaction.mjs';
import { hasVendorReviewCapability } from '../database/vendor-review-capability.mjs';
import { createActivityLogsRepository } from '../repositories/activity-logs.mjs';
import { createVendorManagementRepository } from '../repositories/vendor-management.mjs';
import { AppError } from '../utils/app-error.mjs';
import { mapAdminVendorDetail, mapAdminVendorListItem } from '../utils/management-mapper.mjs';
import {
  validateAdminVendorListQuery,
  requireManagementValidation,
  validateEmptyManagementQuery,
  validateManagementIdParams,
  validateVerificationEvidence,
  validateVerificationStatusBody,
} from '../utils/management-validation.mjs';
import { serializeSuccess } from '../utils/response.mjs';
import { requireVendorReviewMatch } from '../utils/vendor-review-etag.mjs';
import { createTransactionalAuthorization } from './transactional-authorization.mjs';

const DETAIL_MESSAGE = 'Vendor retrieved successfully';
const UPDATE_MESSAGE = 'Vendor verification updated successfully';
const TRANSITIONS = new Map([
  ['PENDING:VERIFIED', 'VENDOR_VERIFICATION_APPROVED'],
  ['PENDING:REJECTED', 'VENDOR_VERIFICATION_REJECTED'],
  ['VERIFIED:SUSPENDED', 'VENDOR_VERIFICATION_SUSPENDED'],
  ['SUSPENDED:VERIFIED', 'VENDOR_VERIFICATION_REINSTATED'],
]);

function conflict(publicCode, publicMessage) {
  return new AppError({ status: 409, publicCode, publicMessage });
}

function requireTransition(current, nextStatus) {
  const action = TRANSITIONS.get(`${current.verificationStatus}:${nextStatus}`);
  if (!action) throw conflict('INVALID_VERIFICATION_TRANSITION', 'Invalid verification transition');
  if (nextStatus === 'VERIFIED') {
    if (current.owner.role !== 'VENDOR' || current.owner.accountStatus !== 'ACTIVE') {
      throw conflict('VENDOR_OWNER_NOT_ELIGIBLE', 'Vendor owner is not eligible');
    }
    if (validateVerificationEvidence(current.verificationEvidence).errors.length > 0) {
      throw conflict('VERIFICATION_EVIDENCE_REQUIRED', 'Valid verification evidence is required');
    }
  }
  return action;
}

export function createAdminVendorService({ db, now = Date.now, reviewTag = null } = {}) {
  const authorizeActor = createTransactionalAuthorization({ db, now });
  const runInTransaction = createTransactionRunner(db);
  const vendors = createVendorManagementRepository(db, { reviewRevisions: reviewTag !== null });
  const activityLogs = reviewTag === null ? null : createActivityLogsRepository(db);

  function asAdmin(auth, operation) {
    try {
      return runInTransaction(() => operation(authorizeActor(auth, 'ADMIN')));
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError();
    }
  }

  function listVendors(auth, query = {}) {
    return asAdmin(auth, () => {
      const { search, verificationStatus, accountStatus, page, limit } =
        requireManagementValidation(validateAdminVendorListQuery(query), 'query');
      const { rows, totalItems } = vendors.listForAdmin({
        search,
        verificationStatus,
        accountStatus,
        limit,
        offset: (page - 1) * limit,
      });

      return {
        items: rows.map(mapAdminVendorListItem),
        pagination: { page, limit, totalItems, totalPages: Math.ceil(totalItems / limit) },
      };
    });
  }

  function requireVendor(id) {
    const row = vendors.findById(id);
    if (row === null) {
      throw new AppError({ status: 404, publicCode: 'VENDOR_NOT_FOUND', publicMessage: 'Vendor not found' });
    }
    return row;
  }

  function withVendor(auth, params, query, read) {
    return asAdmin(auth, () => {
      const { id } = requireManagementValidation(validateManagementIdParams(params), 'params');
      requireManagementValidation(validateEmptyManagementQuery(query), 'query');
      return read(requireVendor(id));
    });
  }

  function getVendorDetail(auth, params, query = {}) {
    return withVendor(auth, params, query, mapAdminVendorDetail);
  }

  function getVendorReview(auth, params, query = {}) {
    return withVendor(auth, params, query, row => {
      const body = serializeSuccess(DETAIL_MESSAGE, mapAdminVendorDetail(row));
      if (reviewTag === null) return { body };
      if (!hasVendorReviewCapability(db)) throw new AppError({ status: 503 });
      return { body, etag: reviewTag(row.id, row.reviewRevision, body) };
    });
  }

  function updateVendorVerification(auth, params, body, query, ifMatch) {
    return asAdmin(auth, actor => {
      const { id } = requireManagementValidation(validateManagementIdParams(params), 'params');
      requireManagementValidation(validateEmptyManagementQuery(query), 'query');
      const { verificationStatus } = requireManagementValidation(validateVerificationStatusBody(body), 'body');
      if (reviewTag === null || !hasVendorReviewCapability(db)) throw new AppError({ status: 503 });
      const current = requireVendor(id);
      const action = requireTransition(current, verificationStatus);
      const reviewed = serializeSuccess(DETAIL_MESSAGE, mapAdminVendorDetail(current));
      requireVendorReviewMatch(ifMatch, reviewTag(id, current.reviewRevision, reviewed));

      const next = { verificationStatus, verifiedBy: null, verifiedAt: null };
      if (verificationStatus === 'VERIFIED') {
        next.verifiedBy = actor.userId;
        next.verifiedAt = new Date(now()).toISOString();
      } else if (verificationStatus === 'SUSPENDED') {
        next.verifiedBy = current.verifiedBy;
        next.verifiedAt = current.verifiedAt;
      }

      if (vendors.updateVerification(id, {
        ...next, expectedStatus: current.verificationStatus, expectedRevision: current.reviewRevision,
      }) !== 1) throw new AppError();
      activityLogs.createActivityLog({ actorId: actor.userId, targetUserId: current.userId, action, result: 'SUCCESS' });

      const updated = vendors.findById(id);
      if (!updated || updated.id !== id || updated.userId !== current.userId ||
          updated.reviewRevision !== current.reviewRevision + 1 ||
          Object.entries(next).some(([field, value]) => updated[field] !== value)) throw new AppError();
      return { body: serializeSuccess(UPDATE_MESSAGE, mapAdminVendorDetail(updated)) };
    });
  }

  return { listVendors, getVendorDetail, getVendorReview, updateVendorVerification };
}
