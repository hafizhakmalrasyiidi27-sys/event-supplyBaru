
import {
  createMockUserRepository,
} from "./mockUserRepository.js";

import {
  createMockVendorRepository,
} from "./mockVendorRepository.js";

export class MockDashboardIntegrationError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "MockDashboardIntegrationError";
    this.code = code;
  }
}

function fail(code, message) {
  throw new MockDashboardIntegrationError(
    code,
    message
  );
}

export function createMockDashboardIntegration({
  initialUsers,
  initialVendors,
} = {}) {
  const users = createMockUserRepository({
    initialUsers,
  });

  const vendors = createMockVendorRepository({
    initialVendors,
  });

  // Restore MOCK vendor owners from persisted vendor records.
  // This is necessary because authenticated MOCK identities
  // are not part of the original demo user dataset.
  function restoreVendorOwners() {
    const storedVendors = vendors.listVendors();

    for (const vendor of storedVendors) {
      const owner = vendor.owner;

      if (!owner || !owner.id) {
        fail(
          "INVALID_VENDOR_OWNER",
          "Stored vendor owner information is unavailable."
        );
      }

      if (!users.getUser(owner.id)) {
        users.addUser({
          id: owner.id,
          name: owner.name,
          email: owner.email,
          role: "VENDOR",
          accountStatus: vendor.accountStatus || "ACTIVE",
          createdAt: null,
          lastLoginAt: null,
          updatedAt: null,
          version: 0,
          isMock: true,
        });
      }
    }
  }

  // Restore owners before validating vendor relationships.
  restoreVendorOwners();

  function ensureMockUser(user) {
    return users.addUser({
      ...user,
      isMock: true,
    });
  }

  function requireUser(userId, role) {
    const user = users.getUser(userId);

    if (!user || user.role !== role) {
      fail(
        "FORBIDDEN",
        "Account identity is unavailable."
      );
    }

    return user;
  }

  function requireActiveUser(userId, role) {
    const user = requireUser(userId, role);

    if (user.accountStatus !== "ACTIVE") {
      fail(
        "ACCOUNT_SUSPENDED",
        "This account is suspended."
      );
    }

    return user;
  }

  function projectVendor(vendor) {
    if (!vendor) return null;

    const owner = requireUser(
      vendor.owner.id,
      "VENDOR"
    );

    return {
      ...vendor,
      accountStatus: owner.accountStatus,
      accountVersion: owner.version,
    };
  }

  // Validate owner relationships after restoration.
  vendors.listVendors().forEach(projectVendor);

  function getRevision() {
    return (
      users.getRevision() +
      vendors.getRevision()
    );
  }

  function subscribe(listener) {
    if (typeof listener !== "function") {
      fail(
        "INVALID_LISTENER",
        "A listener function is required."
      );
    }

    const unsubscribeUsers =
      users.subscribe(() => listener());

    const unsubscribeVendors =
      vendors.subscribe(() => listener());

    return () => {
      unsubscribeUsers();
      unsubscribeVendors();
    };
  }

  function createVendorRepositoryView({
    guard = () => {},
    ownerId = null,
  } = {}) {
    function checkOwner(vendor) {
      if (
        ownerId &&
        vendor &&
        vendor.owner.id !== ownerId
      ) {
        fail(
          "FORBIDDEN",
          "Cross-owner access is not permitted."
        );
      }
    }

    function listVendors() {
      guard();

      return vendors.listVendors().map(projectVendor);
    }

    function getVendor(vendorId) {
      guard();

      const vendor = vendors.getVendor(vendorId);

      checkOwner(vendor);

      return projectVendor(vendor);
    }

    function getVendorByOwnerId(id) {
      guard();

      if (ownerId && id !== ownerId) {
        fail(
          "FORBIDDEN",
          "Cross-owner access is not permitted."
        );
      }

      return projectVendor(
        vendors.getVendorByOwnerId(id)
      );
    }

    function getAuditHistory(vendorId) {
      guard();

      checkOwner(
        vendors.getVendor(vendorId)
      );

      return vendors.getAuditHistory(vendorId);
    }

    function commitVendorChange({
      vendorId,
      expectedVendor,
      nextVendor,
      auditRecord,
    }) {
      guard();

      const raw = vendors.getVendor(vendorId);

      if (!raw) {
        fail(
          "VENDOR_NOT_FOUND",
          "Vendor profile was not found."
        );
      }

      checkOwner(raw);

      const current = projectVendor(raw);

      if (
        JSON.stringify(expectedVendor) !==
        JSON.stringify(current)
      ) {
        fail(
          "STATUS_CONFLICT",
          "Vendor or account data changed. Review again."
        );
      }

      if (
        nextVendor?.accountStatus !==
          current.accountStatus ||
        nextVendor?.accountVersion !==
          current.accountVersion
      ) {
        fail(
          "PROTECTED_ACCOUNT_STATE",
          "Account state must be managed through User Management."
        );
      }

      if (ownerId && auditRecord?.actorId !== ownerId) {
        fail(
          "FORBIDDEN",
          "Invalid vendor audit actor."
        );
      }

      const {
        accountVersion,
        ...vendorRecord
      } = nextVendor;

      const result = vendors.commitVendorChange({
        vendorId,
        expectedVendor: raw,
        nextVendor: {
          ...vendorRecord,
          accountStatus: raw.accountStatus,
        },
        auditRecord,
      });

      return {
        ...result,
        vendor: projectVendor(result.vendor),
      };
    }

    function createVendor({
      vendor,
      auditRecord,
    }) {
      guard();

      checkOwner(vendor);

      const owner = requireActiveUser(
        vendor.owner.id,
        "VENDOR"
      );

      if (ownerId && auditRecord?.actorId !== ownerId) {
        fail(
          "FORBIDDEN",
          "Invalid vendor audit actor."
        );
      }

      const {
        accountVersion,
        ...vendorRecord
      } = vendor;

      const result = vendors.createVendor({
        vendor: {
          ...vendorRecord,
          owner: {
            id: owner.id,
            name: owner.name,
            email: owner.email,
          },
          accountStatus: owner.accountStatus,
        },
        auditRecord,
      });

      return {
        ...result,
        vendor: projectVendor(result.vendor),
      };
    }

    return Object.freeze({
      mode: "MOCK",
      listVendors,
      getVendor,
      getVendorByOwnerId,
      getAuditHistory,
      commitVendorChange,
      createVendor,
      subscribe,
      getRevision,
    });
  }

  function openAdminWorkspace(adminId) {
    const actor = requireActiveUser(
      adminId,
      "ADMIN"
    );

    const guard = () => {
      requireActiveUser(adminId, "ADMIN");
    };

    return Object.freeze({
      actor,
      userRepository: users,
      vendorRepository:
        createVendorRepositoryView({ guard }),
    });
  }

  function openVendorSession(userId) {
    const actor = requireActiveUser(
      userId,
      "VENDOR"
    );

    const sessionVersion = actor.version;

    function assertAccess() {
      const current = requireActiveUser(
        userId,
        "VENDOR"
      );

      if (current.version !== sessionVersion) {
        fail(
          "SESSION_REVOKED",
          "Account state changed. Start a new DEMO session."
        );
      }

      return current;
    }

    return Object.freeze({
      actor,
      sessionVersion,
      assertAccess,
      repository:
        createVendorRepositoryView({
          guard: assertAccess,
          ownerId: userId,
        }),
    });
  }

  return Object.freeze({
    mode: "MOCK",
    ensureMockUser,
    openAdminWorkspace,
    openVendorSession,
    getAccount: id => users.getUser(id),
    subscribe,
    getRevision,
  });
}
