
/**
 * Event Supply - Shared Vendor Mock Repository
 *
 * Scope: Admin Center & Vendor Center
 * Features: A02 and V02
 *
 * Explicit DEMO mode only.
 * Uses browser localStorage for MOCK persistence.
 * No network requests.
 *
 * Role and ownership checks belong to adapters.
 * Production authorization must be enforced by backend.
 */

const STORAGE_KEY = "event-supply:mock-vendors:v1";

function clone(value) {
  return structuredClone(value);
}

function createError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function validateVendor(vendor) {
  if (
    !vendor ||
    typeof vendor.id !== "string" ||
    !vendor.id.trim() ||
    typeof vendor.owner?.id !== "string" ||
    !vendor.owner.id.trim()
  ) {
    throw createError(
      "INVALID_VENDOR",
      "Invalid mock vendor record."
    );
  }
}

function readStoredData() {
  try {
    if (typeof window === "undefined") {
      return null;
    }

    const raw = window.localStorage.getItem(STORAGE_KEY);

    if (!raw) return null;

    const parsed = JSON.parse(raw);

    if (
      !parsed ||
      !Array.isArray(parsed.vendors) ||
      !Array.isArray(parsed.auditHistory)
    ) {
      return null;
    }

    return parsed;
  } catch (error) {
    console.warn(
      "Unable to read DEMO vendor storage.",
      error
    );

    return null;
  }
}

export function createMockVendorRepository({
  initialVendors,
} = {}) {
  if (!Array.isArray(initialVendors)) {
    throw createError(
      "INVALID_DATASET",
      "An explicit mock vendor dataset is required."
    );
  }

  const storedData = readStoredData();

  const vendors = new Map();
  const ownerIndex = new Map();
  const auditHistory = [];
  const listeners = new Set();

  let revision = Number.isSafeInteger(storedData?.revision)
    ? storedData.revision
    : 0;

  // Start with original demo data.
  for (const vendor of initialVendors) {
    validateVendor(vendor);

    if (vendors.has(vendor.id)) {
      throw createError(
        "DUPLICATE_VENDOR",
        "Duplicate vendor ID."
      );
    }

    if (ownerIndex.has(vendor.owner.id)) {
      throw createError(
        "DUPLICATE_OWNER",
        "Duplicate vendor owner."
      );
    }

    vendors.set(vendor.id, clone(vendor));

    ownerIndex.set(
      vendor.owner.id,
      vendor.id
    );
  }

  // Restore saved data.
  // Existing IDs are updated; newly created vendors are added.
  if (storedData) {
    for (const vendor of storedData.vendors) {
      validateVendor(vendor);

      const previous = vendors.get(vendor.id);

      if (
        previous &&
        previous.owner.id !== vendor.owner.id
      ) {
        throw createError(
          "INVALID_STORAGE",
          "Stored vendor ownership does not match."
        );
      }

      const existingOwnerVendorId =
        ownerIndex.get(vendor.owner.id);

      if (
        existingOwnerVendorId &&
        existingOwnerVendorId !== vendor.id
      ) {
        throw createError(
          "INVALID_STORAGE",
          "Stored vendor owner is duplicated."
        );
      }

      vendors.set(vendor.id, clone(vendor));

      ownerIndex.set(
        vendor.owner.id,
        vendor.id
      );
    }

    auditHistory.push(
      ...clone(storedData.auditHistory)
    );
  }

  function persist() {
    try {
      if (typeof window === "undefined") {
        return;
      }

      const snapshot = {
        version: 1,
        revision,
        vendors: [...vendors.values()],
        auditHistory,
      };

      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(snapshot)
      );
    } catch (error) {
      console.warn(
        "Unable to persist DEMO vendor data.",
        error
      );
    }
  }

  function notify() {
    revision++;

    // Save before notifying subscribers.
    persist();

    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        console.warn(
          "DEMO repository listener failed.",
          error
        );
      }
    }
  }

  function listVendors() {
    return clone([...vendors.values()]);
  }

  function getVendor(vendorId) {
    const vendor = vendors.get(vendorId);

    return vendor ? clone(vendor) : null;
  }

  function getVendorByOwnerId(ownerId) {
    const vendorId = ownerIndex.get(ownerId);

    return vendorId
      ? getVendor(vendorId)
      : null;
  }

  function getAuditHistory(vendorId) {
    return clone(
      auditHistory.filter(
        record => record.vendorId === vendorId
      )
    );
  }

  function getRevision() {
    return revision;
  }

  function subscribe(listener) {
    if (typeof listener !== "function") {
      throw createError(
        "INVALID_LISTENER",
        "A listener function is required."
      );
    }

    listeners.add(listener);

    return () => {
      listeners.delete(listener);
    };
  }

  function commitVendorChange({
    vendorId,
    expectedVendor,
    nextVendor,
    auditRecord,
  } = {}) {
    const current = vendors.get(vendorId);

    if (!current) {
      throw createError(
        "VENDOR_NOT_FOUND",
        "Vendor information is unavailable."
      );
    }

    if (
      !expectedVendor ||
      JSON.stringify(current) !==
        JSON.stringify(expectedVendor)
    ) {
      throw createError(
        "STATUS_CONFLICT",
        "Vendor data has changed. Refresh and review again."
      );
    }

    validateVendor(nextVendor);

    if (
      nextVendor.id !== current.id ||
      nextVendor.owner.id !== current.owner.id
    ) {
      throw createError(
        "IMMUTABLE_IDENTITY",
        "Vendor and owner IDs cannot be changed."
      );
    }

    if (
      !auditRecord ||
      auditRecord.vendorId !== vendorId ||
      typeof auditRecord.actorId !== "string" ||
      !auditRecord.actorId.trim() ||
      typeof auditRecord.action !== "string" ||
      !auditRecord.action.trim()
    ) {
      throw createError(
        "INVALID_AUDIT_RECORD",
        "A valid audit record is required."
      );
    }

    const storedVendor = clone({
      ...nextVendor,
      isMock: true,
    });

    const storedAudit = clone({
      ...auditRecord,
      id: `DEMO-AUDIT-${auditHistory.length + 1}`,
      isMock: true,
    });

    vendors.set(vendorId, storedVendor);
    auditHistory.push(storedAudit);

    notify();

    return {
      vendor: clone(storedVendor),
      auditRecord: clone(storedAudit),
      isMock: true,
      dataMode: "MOCK",
    };
  }

  function createVendor({
    vendor,
    auditRecord,
  } = {}) {
    validateVendor(vendor);

    if (vendors.has(vendor.id)) {
      throw createError(
        "DUPLICATE_VENDOR",
        "Vendor ID already exists."
      );
    }

    if (ownerIndex.has(vendor.owner.id)) {
      throw createError(
        "DUPLICATE_OWNER",
        "This owner already has a store."
      );
    }

    if (
      !auditRecord ||
      auditRecord.vendorId !== vendor.id ||
      typeof auditRecord.actorId !== "string" ||
      !auditRecord.actorId.trim() ||
      typeof auditRecord.action !== "string" ||
      !auditRecord.action.trim()
    ) {
      throw createError(
        "INVALID_AUDIT_RECORD",
        "A valid audit record is required."
      );
    }

    const storedVendor = clone({
      ...vendor,
      isMock: true,
    });

    const storedAudit = clone({
      ...auditRecord,
      id: `DEMO-AUDIT-${auditHistory.length + 1}`,
      isMock: true,
    });

    vendors.set(vendor.id, storedVendor);

    ownerIndex.set(
      vendor.owner.id,
      vendor.id
    );

    auditHistory.push(storedAudit);

    notify();

    return {
      vendor: clone(storedVendor),
      auditRecord: clone(storedAudit),
      isMock: true,
      dataMode: "MOCK",
    };
  }

  return Object.freeze({
    mode: "MOCK",
    listVendors,
    getVendor,
    getVendorByOwnerId,
    getAuditHistory,
    getRevision,
    subscribe,
    commitVendorChange,
    createVendor,
  });
}
