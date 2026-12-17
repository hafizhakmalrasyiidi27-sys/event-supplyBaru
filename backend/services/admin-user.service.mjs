import { createTransactionRunner } from '../database/transaction.mjs';
import { createActivityLogsRepository } from '../repositories/activity-logs.mjs';
import { createSessionsRepository } from '../repositories/sessions.mjs';
import { createUsersRepository } from '../repositories/users.mjs';
import { AppError } from '../utils/app-error.mjs';
import { mapAdminUserDetail, mapAdminUserListItem } from '../utils/management-mapper.mjs';
import {
  validateAccountStatusBody,
  validateAdminUserListQuery,
  requireManagementValidation,
  validateEmptyManagementQuery,
  validateManagementIdParams,
} from '../utils/management-validation.mjs';
import { createTransactionalAuthorization } from './transactional-authorization.mjs';

function publicError(status, publicCode, publicMessage) {
  return new AppError({ status, publicCode, publicMessage });
}

function revocationTimestamp(now) {
  const value = now();
  if (!Number.isSafeInteger(value) || value < 0) throw new AppError();
  return new Date(value).toISOString();
}

export function createAdminUserService({ db, now = Date.now } = {}) {
  const authorizeActor = createTransactionalAuthorization({ db, now });
  const runInTransaction = createTransactionRunner(db);
  const users = createUsersRepository(db);
  const sessions = createSessionsRepository(db);
  const activityLogs = createActivityLogsRepository(db);

  function asAdmin(auth, operation) {
    try {
      return runInTransaction(() => operation(authorizeActor(auth, 'ADMIN')));
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError();
    }
  }

  function currentUser(id) {
    const row = users.findUserDetailForAdmin(id);
    if (row === null) throw publicError(404, 'USER_NOT_FOUND', 'User not found');
    if (row.id !== id) throw new AppError();
    return mapAdminUserDetail(row);
  }

  function listUsers(auth, query = {}) {
    return asAdmin(auth, () => {
      const { search, role, accountStatus, page, limit } = requireManagementValidation(validateAdminUserListQuery(query), 'query');
      const { rows, totalItems } = users.listUsersForAdmin({
        search,
        role,
        accountStatus,
        limit,
        offset: (page - 1) * limit,
      });

      return {
        items: rows.map(mapAdminUserListItem),
        pagination: { page, limit, totalItems, totalPages: Math.ceil(totalItems / limit) },
      };
    });
  }

  function getUserDetail(auth, params, query = {}) {
    return asAdmin(auth, () => {
      const { id } = requireManagementValidation(validateManagementIdParams(params), 'params');
      requireManagementValidation(validateEmptyManagementQuery(query), 'query');
      return currentUser(id);
    });
  }

  function updateUserStatus(auth, params, body, query = {}) {
    return asAdmin(auth, actor => {
      const { id } = requireManagementValidation(validateManagementIdParams(params), 'params');
      requireManagementValidation(validateEmptyManagementQuery(query), 'query');
      const { accountStatus: nextStatus } = requireManagementValidation(validateAccountStatusBody(body), 'body');
      const current = currentUser(id);

      if (id === actor.userId || current.role === 'ADMIN') {
        throw publicError(403, 'ADMIN_ACCOUNT_PROTECTED', 'Admin account is protected');
      }
      if (current.accountStatus === nextStatus) {
        throw publicError(409, 'INVALID_ACCOUNT_STATUS_TRANSITION', 'Invalid account status transition');
      }

      if (users.updateAccountStatus(id, current.accountStatus, nextStatus) !== 1) {
        throw new AppError();
      }

      const suspending = nextStatus === 'SUSPENDED';
      if (suspending) {
        const revoked = sessions.revokeAllUserSessions(id, revocationTimestamp(now));
        if (!Number.isSafeInteger(revoked) || revoked < 0) throw new AppError();
      }

      activityLogs.createActivityLog({
        actorId: actor.userId,
        targetUserId: id,
        action: suspending ? 'USER_ACCOUNT_SUSPENDED' : 'USER_ACCOUNT_REACTIVATED',
        result: 'SUCCESS',
      });

      const updated = users.findUserDetailForAdmin(id);
      if (!updated || updated.id !== id || updated.role !== current.role ||
          updated.accountStatus !== nextStatus) {
        throw new AppError();
      }
      return mapAdminUserDetail(updated);
    });
  }

  return { listUsers, getUserDetail, updateUserStatus };
}
