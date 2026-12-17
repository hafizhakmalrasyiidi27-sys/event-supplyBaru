/**
 * Event Supply - Vendor Verification Mock Adapter
 * Feature: A02
 *
 * Explicit DEMO mode only.
 * This adapter does not provide production authorization.
 * No network requests or persistent storage.
 */

import {
  vendorVerificationMock,
} from "../mocks/vendorVerificationMock.js";

import {
  getVerificationSummary,
  isValidVerificationStatus,
  isValidAccountStatus,
  validateVerificationAction,
} from "../domain/vendorVerificationRules.js";

export class MockVerificationError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "MockVerificationError";
    this.code = code;
  }
}

function clone(value) {
  return structuredClone(value);
}

function normalizeSearch(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase();
}

function validatePagination(page, pageSize) {
  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    !Number.isSafeInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > 100
  ) {
    throw new MockVerificationError(
      "INVALID_PAGINATION",
      "Invalid pagination parameters."
    );
  }
}

export function createMockVendorVerificationAdapter({
  actor,
  repository,
  latencyMs = 150,
  now = () => new Date(),
} = {}) {
  if (
    actor?.role !== "ADMIN" ||
    typeof actor.id !== "string" ||
    !actor.id.trim()
  ) {
    throw new MockVerificationError(
      "FORBIDDEN",
      "An explicit demo administrator is required."
    );
  }

  if (
    !Number.isFinite(latencyMs) ||
    latencyMs < 0
  ) {
    throw new MockVerificationError(
      "INVALID_LATENCY",
      "Invalid mock latency."
    );
  }

  const demoActor = Object.freeze({
    id: actor.id,
    role: actor.role,
  });

  const store = repository;

  const requiredMethods = [
    "listVendors",
    "getVendor",
    "getAuditHistory",
    "commitVendorChange",
    "subscribe",
    "getRevision",
  ];

  if (
    store?.mode !== "MOCK" ||
    !requiredMethods.every(
      name => typeof store[name] === "function"
    )
  ) {
    throw new MockVerificationError(
      "INVALID_REPOSITORY",
      "A valid mock repository is required."
    );
  }

  getVerificationSummary(store.listVendors());

  function wait() {
    return new Promise(resolve => {
      setTimeout(resolve, latencyMs);
    });
  }

  function findVendor(vendorId) {
    const vendor = store.getVendor(vendorId);

    if (!vendor) {
      throw new MockVerificationError(
        "VENDOR_NOT_FOUND",
        "Vendor information is unavailable."
      );
    }

    return vendor;
  }

  async function listVendors({
    search = "",
    verificationStatus = "ALL",
    accountStatus = "ALL",
    page = 1,
    pageSize = 10,
  } = {}) {
    validatePagination(page, pageSize);

    if (
      verificationStatus !== "ALL" &&
      !isValidVerificationStatus(
        verificationStatus
      )
    ) {
      throw new MockVerificationError(
        "INVALID_FILTER",
        "Invalid verification status filter."
      );
    }

    if (
      accountStatus !== "ALL" &&
      !isValidAccountStatus(accountStatus)
    ) {
      throw new MockVerificationError(
        "INVALID_FILTER",
        "Invalid account status filter."
      );
    }

    await wait();

    const keyword = normalizeSearch(search);

    const filtered = store.listVendors().filter(vendor => {
      const matchesVerification =
        verificationStatus === "ALL" ||
        vendor.verificationStatus ===
          verificationStatus;

      const matchesAccount =
        accountStatus === "ALL" ||
        vendor.accountStatus === accountStatus;

      const searchableText = normalizeSearch([
        vendor.id,
        vendor.storeName,
        vendor.owner?.name,
        vendor.owner?.email,
      ].join(" "));

      const matchesSearch =
        !keyword ||
        searchableText.includes(keyword);

      return (
        matchesVerification &&
        matchesAccount &&
        matchesSearch
      );
    });

    filtered.sort((a, b) => {
      const dateDifference =
        Date.parse(b.submittedAt) -
        Date.parse(a.submittedAt);

      return dateDifference ||
        a.id.localeCompare(b.id);
    });

    const totalItems = filtered.length;

    const totalPages = Math.ceil(
      totalItems / pageSize
    );

    const safePage = Math.min(
      page,
      Math.max(1, totalPages)
    );

    const start = (safePage - 1) * pageSize;

    const items = filtered
      .slice(start, start + pageSize)
      .map(vendor => ({
        id: vendor.id,
        storeName: vendor.storeName,
        ownerName: vendor.owner?.name ?? "",
        submittedAt: vendor.submittedAt,
        verificationStatus:
          vendor.verificationStatus,
        accountStatus: vendor.accountStatus,
        isMock: true,
      }));

    return {
      isMock: true,
      dataMode: "MOCK",
      items: clone(items),
      pagination: {
        page: safePage,
        pageSize,
        totalItems,
        totalPages,
      },
    };
  }

  async function getVendorDetail(vendorId) {
    await wait();

    return clone({
      ...findVendor(vendorId),
      isMock: true,
      dataMode: "MOCK",
    });
  }

  async function getSummary() {
    await wait();

    return {
      ...getVerificationSummary(store.listVendors()),
      isMock: true,
      dataMode: "MOCK",
    };
  }

  async function getAuditHistory(vendorId) {
    await wait();

    return store.getAuditHistory(vendorId);
  }

  async function performAction(
    vendorId,
    action,
    options = {}
  ) {
    options = structuredClone(options);

    await wait();

    const current = findVendor(vendorId);

    // Compare against the snapshot reviewed by the administrator.
    // Detail responses may contain an additional dataMode field.

    if (options.expectedVendor !== undefined) {
      const expected = options.expectedVendor;

      if (!expected || typeof expected !== "object") {
        throw new MockVerificationError(
          "STATUS_CONFLICT",
          "Invalid reviewed vendor snapshot."
        );
      }

      const {
        dataMode: ignoredDataMode,
        ...expectedRecord
      } = expected;

      const currentRecord = {
        ...current,
        isMock: true,
      };

      if (
        JSON.stringify(expectedRecord) !==
        JSON.stringify(currentRecord)
      ) {
        throw new MockVerificationError(
          "STATUS_CONFLICT",
          "Vendor information has changed. Refresh and review the latest evidence."
        );
      }
    }

    if (
      options.expectedStatus !==
      current.verificationStatus
    ) {
      throw new MockVerificationError(
        "STATUS_CONFLICT",
        "Vendor status has changed. Refresh and review again."
      );
    }

    const validation =
      validateVerificationAction({
        vendor: current,
        action,
        actorRole: demoActor.role,
        reason: options.reason ?? "",
        evidenceReviewed:
          options.evidenceReviewed === true,
      });

    if (!validation.ok) {
      throw new MockVerificationError(
        validation.code,
        validation.message
      );
    }

    const timestamp = now().toISOString();

    const reason =
      typeof options.reason === "string"
        ? options.reason.trim()
        : "";

    const updated = {
      ...current,
      verificationStatus:
        validation.nextStatus,
      updatedAt: timestamp,
      reviewNote:
        reason ||
        `DEMO: ${action} completed.`,
      isMock: true,
    };

    const auditRecord = {

      vendorId,
      actorId: demoActor.id,
      actorRole: demoActor.role,
      action,
      previousStatus:
        current.verificationStatus,
      nextStatus:
        validation.nextStatus,
      reason: reason || null,
      timestamp,
      result: "SUCCESS",
      isMock: true,
    };

    try {
      return store.commitVendorChange({
        vendorId,
        expectedVendor: current,
        nextVendor: updated,
        auditRecord,
      });
    } catch (error) {
      throw new MockVerificationError(
        error.code ?? "REPOSITORY_ERROR",
        error.message ?? "Unable to update vendor."
      );
    }
  }

  return Object.freeze({
    mode: "MOCK",

    subscribe: listener => store.subscribe(listener),
    getRevision: () => store.getRevision(),

    listVendors,
    getVendorDetail,
    getVerificationSummary: getSummary,
    getAuditHistory,

    approveVendor: (vendorId, options) =>
      performAction(
        vendorId,
        "APPROVE",
        options
      ),

    rejectVendor: (vendorId, options) =>
      performAction(
        vendorId,
        "REJECT",
        options
      ),

    suspendVendor: (vendorId, options) =>
      performAction(
        vendorId,
        "SUSPEND",
        options
      ),

    reinstateVendor: (vendorId, options) =>
      performAction(
        vendorId,
        "REINSTATE",
        options
      ),
  });
}
