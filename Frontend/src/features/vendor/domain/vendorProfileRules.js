/**
 * Event Supply - Vendor Profile Business Rules
 * Feature: V02
 *
 * DEMO validation only.
 * Production authorization belongs to backend.
 */

export const PROFILE_ACTION = Object.freeze({
  CREATE: "CREATE_PROFILE",
  UPDATE: "UPDATE_PROFILE",
  RESUBMIT: "RESUBMIT_VERIFICATION",
  UPDATE_EVIDENCE: "UPDATE_EVIDENCE",
});

export const PROFILE_LIMITS = Object.freeze({
  storeName: { min: 3, max: 100 },
  address: { min: 10, max: 300 },
  description: { min: 10, max: 1000 },
  evidenceReference: { min: 8, max: 200 },
});

const VALID_STATUSES = [
  "PENDING",
  "VERIFIED",
  "REJECTED",
  "SUSPENDED",
];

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

function normalizeText(value) {
  return typeof value === "string"
    ? value.trim()
    : "";
}

function validateText(value, limits) {
  return (
    value.length >= limits.min &&
    value.length <= limits.max &&
    !value.includes("\0")
  );
}

export function validateVendorActor({
  actor,
  vendor,
} = {}) {
  if (
    actor?.role !== "VENDOR" ||
    typeof actor.id !== "string" ||
    !actor.id.trim()
  ) {
    return failure(
      "FORBIDDEN",
      "A valid vendor account is required."
    );
  }

  if (
    vendor &&
    vendor.owner?.id !== actor.id
  ) {
    return failure(
      "FORBIDDEN",
      "You cannot access another vendor profile."
    );
  }

  if (
    actor.accountStatus !== "ACTIVE" ||
    (vendor && vendor.accountStatus !== "ACTIVE")
  ) {
    return failure(
      "ACCOUNT_NOT_ACTIVE",
      "Your account is not active."
    );
  }

  return success();
}

export function validateProfileInput(input = {}) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input)
  ) {
    return failure(
      "INVALID_INPUT",
      "A valid profile input is required."
    );
  }

  const allowedFields = [
    "storeName",
    "address",
    "description",
  ];

  if (
    Object.keys(input).some(
      key => !allowedFields.includes(key)
    )
  ) {
    return failure(
      "PROTECTED_FIELD",
      "Profile contains unsupported or protected fields."
    );
  }

  const data = {
    storeName: normalizeText(input.storeName),
    address: normalizeText(input.address),
    description: normalizeText(input.description),
  };

  const fields = {};

  for (const key of allowedFields) {
    const limits = PROFILE_LIMITS[key];

    if (!validateText(data[key], limits)) {
      fields[key] =
        `Must contain ${limits.min}-${limits.max} characters.`;
    }
  }

  if (Object.keys(fields).length > 0) {
    return failure(
      "VALIDATION_ERROR",
      "Please correct the profile information.",
      fields
    );
  }

  return success({ data });
}

export function validateEvidenceInput(value) {
  const reference = normalizeText(value);

  if (
    !validateText(
      reference,
      PROFILE_LIMITS.evidenceReference
    )
  ) {
    return failure(
      "INVALID_EVIDENCE",
      "A valid verification evidence reference is required."
    );
  }

  if (
    !/^DEMO-[A-Z0-9-]+$/i.test(reference)
  ) {
    return failure(
      "INVALID_EVIDENCE",
      "Only DEMO evidence references are supported."
    );
  }

  return success({
    data: {
      reference,
      type: "MOCK_REFERENCE",
      available: true,
    },
  });
}

export function getVendorProfilePermissions({
  actor,
  vendor,
} = {}) {
  const access = validateVendorActor({
    actor,
    vendor,
  });

  const active = access.ok;

  const status =
    vendor?.verificationStatus;

  const knownStatus =
    VALID_STATUSES.includes(status);

  return {
    canView: active,

    canCreate:
      active && !vendor,

    canEdit:
      active &&
      Boolean(vendor) &&
      knownStatus,

    canResubmit:
      active &&
      status === "REJECTED",

    canUpdateEvidence:
      active &&
      status === "VERIFIED",

    businessEligible:
      active &&
      status === "VERIFIED",
  };
}

export function validateVendorProfileAction({
  actor,
  vendor,
  action,
  profile,
  evidenceReference,
} = {}) {
  const access = validateVendorActor({
    actor,
    vendor,
  });

  if (!access.ok) return access;

  const permissions =
    getVendorProfilePermissions({
      actor,
      vendor,
    });

  if (action === PROFILE_ACTION.CREATE) {
    if (!permissions.canCreate) {
      return failure(
        "PROFILE_ALREADY_EXISTS",
        "You already have a store profile."
      );
    }

    const profileResult =
      validateProfileInput(profile);

    if (!profileResult.ok) {
      return profileResult;
    }

    const evidenceResult =
      validateEvidenceInput(evidenceReference);

    if (!evidenceResult.ok) {
      return evidenceResult;
    }

    return success({
      profile: profileResult.data,
      evidence: evidenceResult.data,
      nextStatus: "PENDING",
    });
  }

  if (!vendor) {
    return failure(
      "PROFILE_NOT_FOUND",
      "Store profile is unavailable."
    );
  }

  if (
    !VALID_STATUSES.includes(
      vendor.verificationStatus
    )
  ) {
    return failure(
      "INVALID_VERIFICATION_STATUS",
      "Unknown verification status."
    );
  }

  if (action === PROFILE_ACTION.UPDATE) {
    if (!permissions.canEdit) {
      return failure(
        "INVALID_TRANSITION",
        "Profile editing is currently unavailable."
      );
    }

    const result = validateProfileInput(profile);

    if (!result.ok) return result;

    const materialChanged =
      result.data.storeName !==
        normalizeText(vendor.storeName) ||
      result.data.address !==
        normalizeText(vendor.address);

    const nextStatus =
      vendor.verificationStatus === "VERIFIED" &&
      materialChanged
        ? "PENDING"
        : vendor.verificationStatus;

    return success({
      profile: result.data,
      nextStatus,
    });
  }

  if (
    action === PROFILE_ACTION.RESUBMIT ||
    action === PROFILE_ACTION.UPDATE_EVIDENCE
  ) {
    const allowed =
      action === PROFILE_ACTION.RESUBMIT
        ? permissions.canResubmit
        : permissions.canUpdateEvidence;

    if (!allowed) {
      return failure(
        "INVALID_TRANSITION",
        "This verification action is unavailable."
      );
    }

    const result =
      validateEvidenceInput(evidenceReference);

    if (!result.ok) return result;

    if (
      result.data.reference ===
      vendor.evidence?.reference
    ) {
      return failure(
        "EVIDENCE_UNCHANGED",
        "Please provide a revised evidence reference."
      );
    }

    return success({
      evidence: result.data,
      nextStatus: "PENDING",
    });
  }

  return failure(
    "INVALID_ACTION",
    "Unknown vendor profile action."
  );
}
