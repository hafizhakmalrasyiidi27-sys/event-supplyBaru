export const ACCOUNT_ACTION = Object.freeze({
  SUSPEND: "SUSPEND_ACCOUNT",
  REACTIVATE: "REACTIVATE_ACCOUNT",
});

export const ACCOUNT_STATUS = Object.freeze({
  ACTIVE: "ACTIVE",
  SUSPENDED: "SUSPENDED",
});

export const USER_ROLE = Object.freeze({
  ADMIN: "ADMIN",
  STUDENT: "STUDENT",
  VENDOR: "VENDOR",
});

export const ACCOUNT_LIMITS = Object.freeze({
  reason: Object.freeze({
    min: 1,
    max: 500,
  }),
});

const VALID_ROLES =
  new Set(Object.values(USER_ROLE));

const VALID_STATUSES =
  new Set(Object.values(ACCOUNT_STATUS));

function success(data = {}) {
  return {
    ok: true,
    ...data,
  };
}

function failure(code, message, fields = {}) {
  return {
    ok: false,
    code,
    message,
    fields,
  };
}

function validId(value) {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    !value.includes("\u0000")
  );
}

export function validateAdminActor(actor) {
  if (
    !actor ||
    !validId(actor.id) ||
    actor.role !== USER_ROLE.ADMIN ||
    actor.accountStatus !== ACCOUNT_STATUS.ACTIVE
  ) {
    return failure(
      "FORBIDDEN",
      "An active administrator is required."
    );
  }

  return success();
}

export function validateUserTarget({
  actor,
  user,
} = {}) {
  const actorValidation =
    validateAdminActor(actor);

  if (!actorValidation.ok) {
    return actorValidation;
  }

  if (!user || !validId(user.id)) {
    return failure(
      "USER_NOT_FOUND",
      "User account was not found."
    );
  }

  if (!VALID_ROLES.has(user.role)) {
    return failure(
      "INVALID_ROLE",
      "Unknown user role."
    );
  }

  if (!VALID_STATUSES.has(user.accountStatus)) {
    return failure(
      "INVALID_STATUS",
      "Unknown account status."
    );
  }

  if (
    user.id === actor.id ||
    user.role === USER_ROLE.ADMIN
  ) {
    return failure(
      "PROTECTED_ACCOUNT",
      "Administrator accounts are protected."
    );
  }

  return success();
}

export function validateAccountReason(
  reason,
  { required = false } = {}
) {
  if (
    typeof reason !== "string" ||
    reason.includes("\u0000")
  ) {
    return failure(
      "INVALID_REASON",
      "Invalid account status reason.",
      {
        reason: "Enter a valid reason.",
      }
    );
  }

  const normalized = reason.trim();

  if (
    required &&
    normalized.length < ACCOUNT_LIMITS.reason.min
  ) {
    return failure(
      "REASON_REQUIRED",
      "A suspension reason is required.",
      {
        reason: "Please enter a suspension reason.",
      }
    );
  }

  if (
    normalized.length > ACCOUNT_LIMITS.reason.max
  ) {
    return failure(
      "INVALID_REASON",
      "Reason exceeds the maximum length.",
      {
        reason: "Maximum 500 characters.",
      }
    );
  }

  return success({
    data: normalized,
  });
}

export function getUserManagementPermissions({
  actor,
  user,
} = {}) {
  const adminValidation =
    validateAdminActor(actor);

  const targetValidation =
    validateUserTarget({
      actor,
      user,
    });

  const canManage =
    targetValidation.ok;

  const validVersion =
    Number.isSafeInteger(user?.version) &&
    user.version >= 0 &&
    Number.isSafeInteger(user.version + 1);

  return {
    canViewDirectory:
      adminValidation.ok,

    canViewDetail:
      adminValidation.ok &&
      validId(user?.id),

    canManageAccount:
      canManage && validVersion,

    canSuspend:
      canManage &&
      validVersion &&
      user.accountStatus === ACCOUNT_STATUS.ACTIVE,

    canReactivate:
      canManage &&
      validVersion &&
      user.accountStatus === ACCOUNT_STATUS.SUSPENDED,

    canChangeRole: false,

    canViewCredentials: false,

    canResetPassword: false,

    protectedAccount:
      Boolean(
        user &&
        (
          user.role === USER_ROLE.ADMIN ||
          user.id === actor?.id
        )
      ),
  };
}

export function getAvailableAccountActions({
  actor,
  user,
} = {}) {
  const permissions =
    getUserManagementPermissions({
      actor,
      user,
    });

  const actions = [];

  if (permissions.canSuspend) {
    actions.push(ACCOUNT_ACTION.SUSPEND);
  }

  if (permissions.canReactivate) {
    actions.push(ACCOUNT_ACTION.REACTIVATE);
  }

  return actions;
}

export function validateAccountAction({
  actor,
  user,
  action,
  expectedVersion,
  reason = "",
} = {}) {
  const targetValidation =
    validateUserTarget({
      actor,
      user,
    });

  if (!targetValidation.ok) {
    return targetValidation;
  }

  if (
    !Object.values(ACCOUNT_ACTION)
      .includes(action)
  ) {
    return failure(
      "INVALID_ACTION",
      "Unknown account management action."
    );
  }

  if (
    !Number.isSafeInteger(user.version) ||
    user.version < 0 ||
    !Number.isSafeInteger(user.version + 1)
  ) {
    return failure(
      "INVALID_VERSION",
      "Invalid account record version."
    );
  }

  if (
    !Number.isSafeInteger(expectedVersion) ||
    expectedVersion < 0
  ) {
    return failure(
      "EXPECTED_VERSION_REQUIRED",
      "A valid reviewed account version is required."
    );
  }

  if (expectedVersion !== user.version) {
    return failure(
      "STATUS_CONFLICT",
      "Account data has changed. Review again."
    );
  }

  const isSuspend =
    action === ACCOUNT_ACTION.SUSPEND;

  const requiredStatus =
    isSuspend
      ? ACCOUNT_STATUS.ACTIVE
      : ACCOUNT_STATUS.SUSPENDED;

  if (user.accountStatus !== requiredStatus) {
    return failure(
      "INVALID_TRANSITION",
      "This action is unavailable for the current account status."
    );
  }

  const reasonValidation =
    validateAccountReason(reason, {
      required: isSuspend,
    });

  if (!reasonValidation.ok) {
    return reasonValidation;
  }

  return success({
    data: {
      userId: user.id,
      actorId: actor.id,
      action,
      expectedVersion,
      previousStatus: user.accountStatus,
      nextStatus:
        isSuspend
          ? ACCOUNT_STATUS.SUSPENDED
          : ACCOUNT_STATUS.ACTIVE,
      reason: reasonValidation.data,
    },
  });
}
