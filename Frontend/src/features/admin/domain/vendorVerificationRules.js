/**
 * Event Supply - Vendor Verification Business Rules
 * Feature: A02
 * Reference: BRD Admin & Vendor Center v1.0
 *
 * Frontend validation and mock business rules only.
 * Production authorization must be enforced by backend.
 */

export const VERIFICATION_ACTION = Object.freeze({
  APPROVE: "APPROVE",
  REJECT: "REJECT",
  SUSPEND: "SUSPEND",
  REINSTATE: "REINSTATE",
});

export const VERIFICATION_TRANSITIONS = Object.freeze({
  PENDING: Object.freeze({
    APPROVE: "VERIFIED",
    REJECT: "REJECTED",
  }),

  VERIFIED: Object.freeze({
    SUSPEND: "SUSPENDED",
  }),

  REJECTED: Object.freeze({}),

  SUSPENDED: Object.freeze({
    REINSTATE: "VERIFIED",
  }),
});

export const VERIFICATION_STATUSES = Object.freeze([
  "PENDING",
  "VERIFIED",
  "REJECTED",
  "SUSPENDED",
]);

export const ACCOUNT_STATUSES = Object.freeze([
  "ACTIVE",
  "SUSPENDED",
]);

function failure(code, message) {
  return {
    ok: false,
    code,
    message,
    nextStatus: null,
  };
}

function success(nextStatus) {
  return {
    ok: true,
    code: null,
    message: null,
    nextStatus,
  };
}

export function isValidVerificationStatus(status) {
  return VERIFICATION_STATUSES.includes(status);
}

export function isValidAccountStatus(status) {
  return ACCOUNT_STATUSES.includes(status);
}

export function getAvailableVerificationActions(status) {
  if (!isValidVerificationStatus(status)) {
    return [];
  }

  return Object.keys(
    VERIFICATION_TRANSITIONS[status]
  );
}

export function hasVerificationEvidence(vendor) {
  const evidence = vendor?.evidence;

  return Boolean(
    evidence?.available === true &&
    typeof evidence.reference === "string" &&
    evidence.reference.trim().length > 0
  );
}

export function isVendorBusinessEligible(vendor) {
  return Boolean(
    vendor &&
    vendor.accountStatus === "ACTIVE" &&
    vendor.verificationStatus === "VERIFIED"
  );
}

export function validateVerificationAction({
  vendor,
  action,
  actorRole,
  reason = "",
  evidenceReviewed = false,
} = {}) {
  if (actorRole !== "ADMIN") {
    return failure(
      "FORBIDDEN",
      "Only administrators can manage vendor verification."
    );
  }

  if (!vendor || !vendor.id) {
    return failure(
      "VENDOR_NOT_FOUND",
      "Vendor information is unavailable."
    );
  }

  if (
    !isValidVerificationStatus(
      vendor.verificationStatus
    )
  ) {
    return failure(
      "INVALID_VERIFICATION_STATUS",
      "Vendor verification status is invalid."
    );
  }

  if (
    !isValidAccountStatus(vendor.accountStatus)
  ) {
    return failure(
      "INVALID_ACCOUNT_STATUS",
      "Vendor account status is invalid."
    );
  }

  const transitions =
    VERIFICATION_TRANSITIONS[
      vendor.verificationStatus
    ];

  if (
    typeof action !== "string" ||
    !Object.hasOwn(transitions, action)
  ) {
    return failure(
      "INVALID_TRANSITION",
      "This action is unavailable for the current status."
    );
  }

  if (
    action === VERIFICATION_ACTION.APPROVE ||
    action === VERIFICATION_ACTION.REINSTATE
  ) {
    if (!hasVerificationEvidence(vendor)) {
      return failure(
        "EVIDENCE_REQUIRED",
        "Verification evidence is required."
      );
    }

    if (evidenceReviewed !== true) {
      return failure(
        "EVIDENCE_NOT_REVIEWED",
        "Review the verification evidence first."
      );
    }
  }

  if (
    (
      action === VERIFICATION_ACTION.APPROVE ||
      action === VERIFICATION_ACTION.REINSTATE
    ) &&
    vendor.accountStatus !== "ACTIVE"
  ) {
    return failure(
      "ACCOUNT_NOT_ACTIVE",
      "The owner account must be active before approval or reinstatement."
    );
  }

  if (
    action === VERIFICATION_ACTION.REJECT ||
    action === VERIFICATION_ACTION.SUSPEND
  ) {
    if (
      typeof reason !== "string" ||
      !reason.trim()
    ) {
      return failure(
        "REASON_REQUIRED",
        "Please provide a reason for this action."
      );
    }
  }

  return success(transitions[action]);
}

export function getVerificationSummary(vendors) {
  if (!Array.isArray(vendors)) {
    throw new TypeError(
      "Vendor summary requires an array."
    );
  }

  const summary = {
    total: vendors.length,
    PENDING: 0,
    VERIFIED: 0,
    REJECTED: 0,
    SUSPENDED: 0,
  };

  for (const vendor of vendors) {
    const status = vendor?.verificationStatus;

    if (!isValidVerificationStatus(status)) {
      throw new TypeError(
        "Invalid vendor verification status."
      );
    }

    summary[status]++;
  }

  return summary;
}
