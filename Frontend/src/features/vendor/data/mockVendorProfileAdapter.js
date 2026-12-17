/**
 * Event Supply - Vendor Profile Mock Adapter
 * Feature: V02
 *
 * Explicit DEMO mode only.
 * Uses the shared A02/V02 vendor repository.
 * No network requests or persistent storage.
 */

import {
  PROFILE_ACTION,
  validateVendorActor,
  validateVendorProfileAction,
  getVendorProfilePermissions,
} from "../domain/vendorProfileRules.js";

export class MockVendorProfileError extends Error {
  constructor(code, message, fields = {}) {
    super(message);
    this.name = "MockVendorProfileError";
    this.code = code;
    this.fields = fields;
  }
}

function throwValidation(result) {
  throw new MockVendorProfileError(
    result.code,
    result.message,
    result.fields ?? {}
  );
}

export function createMockVendorProfileAdapter({
  actor,
  repository,
  latencyMs = 150,
  now = () => new Date(),
} = {}) {
  const access = validateVendorActor({ actor });

  if (!access.ok) {
    throwValidation(access);
  }

  const requiredMethods = [
    "listVendors",
    "getVendorByOwnerId",
    "getAuditHistory",
    "createVendor",
    "commitVendorChange",
    "subscribe",
    "getRevision",
  ];

  if (
    repository?.mode !== "MOCK" ||
    !requiredMethods.every(
      name =>
        typeof repository[name] === "function"
    )
  ) {
    throw new MockVendorProfileError(
      "INVALID_REPOSITORY",
      "A shared mock repository is required."
    );
  }

  if (
    !Number.isFinite(latencyMs) ||
    latencyMs < 0
  ) {
    throw new MockVendorProfileError(
      "INVALID_LATENCY",
      "Invalid mock latency."
    );
  }

  const demoActor = Object.freeze({
    id: actor.id,
    name: actor.name,
    email: actor.email,
    role: actor.role,
    accountStatus: actor.accountStatus,
  });

  function wait() {
    return new Promise(resolve => {
      setTimeout(resolve, latencyMs);
    });
  }

  function getCurrentVendor() {
    const vendor =
      repository.getVendorByOwnerId(
        demoActor.id
      );

    const access = validateVendorActor({
      actor: demoActor,
      vendor,
    });

    if (!access.ok) {
      throwValidation(access);
    }

    return vendor;
  }

  function generateVendorId() {
    const existingIds = new Set(
      repository.listVendors()
        .map(vendor => vendor.id)
    );

    let number = 1;

    while (
      existingIds.has(
        `VND-${String(number).padStart(3, "0")}`
      )
    ) {
      number++;
    }

    return `VND-${String(number).padStart(3, "0")}`;
  }

  function buildResponse(vendor) {
    return {
      vendor: structuredClone(vendor),

      permissions: getVendorProfilePermissions({
        actor: demoActor,
        vendor,
      }),

      hasProfile: Boolean(vendor),
      isMock: true,
      dataMode: "MOCK",
    };
  }

  async function getProfile() {
    await wait();

    return buildResponse(
      getCurrentVendor()
    );
  }

  async function getVerificationHistory() {
    await wait();

    const vendor = getCurrentVendor();

    if (!vendor) return [];

    return repository
      .getAuditHistory(vendor.id)
      .map(record => ({
        id: record.id,
        action: record.action,
        previousStatus:
          record.previousStatus ?? null,
        nextStatus:
          record.nextStatus ?? null,
        reason: record.reason ?? null,
        timestamp: record.timestamp,
        result: record.result,
        isMock: true,
      }));
  }

  function makeAuditRecord({
    vendorId,
    action,
    previousStatus,
    nextStatus,
    timestamp,
    reason = null,
  }) {
    return {
      vendorId,
      actorId: demoActor.id,
      actorRole: demoActor.role,
      action,
      previousStatus,
      nextStatus,
      timestamp,
      reason,
      result: "SUCCESS",
      isMock: true,
    };
  }

  async function performAction(
    action,
    options = {}
  ) {
    // Capture the submitted input before async work.
    const submitted = structuredClone(options);

    await wait();

    const current = getCurrentVendor();

    if (
      action !== PROFILE_ACTION.CREATE &&
      current
    ) {
      if (!submitted.expectedVendor) {
        throw new MockVendorProfileError(
          "EXPECTED_SNAPSHOT_REQUIRED",
          "Refresh your profile before continuing."
        );
      }

      if (
        JSON.stringify(
          submitted.expectedVendor
        ) !== JSON.stringify(current)
      ) {
        throw new MockVendorProfileError(
          "STATUS_CONFLICT",
          "Your profile has changed. Refresh and review again."
        );
      }
    }

    const validation =
      validateVendorProfileAction({
        actor: demoActor,
        vendor: current,
        action,
        profile: submitted.profile,
        evidenceReference:
          submitted.evidenceReference,
      });

    if (!validation.ok) {
      throwValidation(validation);
    }

    const timestamp = now().toISOString();

    try {
      if (action === PROFILE_ACTION.CREATE) {
        if (
          typeof demoActor.name !== "string" ||
          !demoActor.name.trim() ||
          typeof demoActor.email !== "string" ||
          !demoActor.email.trim()
        ) {
          throw new MockVendorProfileError(
            "INVALID_ACTOR_PROFILE",
            "Owner information is incomplete."
          );
        }

        const vendor = {
          id: generateVendorId(),

          ...validation.profile,

          owner: {
            id: demoActor.id,
            name: demoActor.name,
            email: demoActor.email,
          },

          accountStatus:
            demoActor.accountStatus,

          verificationStatus:
            validation.nextStatus,

          evidence: {
            ...validation.evidence,
            submittedAt: timestamp,
          },

          submittedAt: timestamp,
          updatedAt: timestamp,
          reviewNote: null,
          isMock: true,
        };

        const result = repository.createVendor({
          vendor,

          auditRecord: makeAuditRecord({
            vendorId: vendor.id,
            action,
            previousStatus: null,
            nextStatus:
              vendor.verificationStatus,
            timestamp,
          }),
        });

        return {
          ...buildResponse(result.vendor),
          auditRecord: result.auditRecord,
        };
      }

      let updated = {
        ...current,
        updatedAt: timestamp,
        verificationStatus:
          validation.nextStatus,
        isMock: true,
      };

      if (action === PROFILE_ACTION.UPDATE) {
        updated = {
          ...updated,
          ...validation.profile,
        };
      }

      if (
        action === PROFILE_ACTION.RESUBMIT ||
        action === PROFILE_ACTION.UPDATE_EVIDENCE
      ) {
        updated = {
          ...updated,

          evidence: {
            ...validation.evidence,
            submittedAt: timestamp,
          },

          submittedAt: timestamp,
          reviewNote: null,
        };
      }

      const result =
        repository.commitVendorChange({
          vendorId: current.id,
          expectedVendor: current,
          nextVendor: updated,

          auditRecord: makeAuditRecord({
            vendorId: current.id,
            action,
            previousStatus:
              current.verificationStatus,
            nextStatus:
              updated.verificationStatus,
            timestamp,
          }),
        });

      return {
        ...buildResponse(result.vendor),
        auditRecord: result.auditRecord,
      };

    } catch (error) {
      if (error instanceof MockVendorProfileError) {
        throw error;
      }

      throw new MockVendorProfileError(
        error.code ?? "REPOSITORY_ERROR",
        error.message ?? "Unable to update profile."
      );
    }
  }

  return Object.freeze({
    mode: "MOCK",

    getProfile,
    getVerificationHistory,

    subscribe: listener =>
      repository.subscribe(listener),

    getRevision: () =>
      repository.getRevision(),

    createProfile: options =>
      performAction(
        PROFILE_ACTION.CREATE,
        options
      ),

    updateProfile: options =>
      performAction(
        PROFILE_ACTION.UPDATE,
        options
      ),

    resubmitVerification: options =>
      performAction(
        PROFILE_ACTION.RESUBMIT,
        options
      ),

    updateEvidence: options =>
      performAction(
        PROFILE_ACTION.UPDATE_EVIDENCE,
        options
      ),
  });
}
