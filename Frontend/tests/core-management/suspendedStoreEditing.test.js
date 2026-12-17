import test from "node:test";
import assert from "node:assert/strict";

import {
  PROFILE_ACTION,
  getVendorProfilePermissions,
  validateVendorProfileAction,
} from "../../src/features/vendor/domain/vendorProfileRules.js";

import {
  vendorVerificationMock,
} from "../../src/features/admin/mocks/vendorVerificationMock.js";

import {
  userManagementMock,
} from "../../src/features/admin/mocks/userManagementMock.js";

import {
  createMockDashboardIntegration,
} from "../../src/features/dashboard-shared/data/mockDashboardIntegration.js";

import {
  createVendorProfileDataSource,
} from "../../src/features/vendor/data/vendorProfileDataSource.js";

import {
  createVendorVerificationDataSource,
} from "../../src/features/admin/data/vendorVerificationDataSource.js";

import {
  createUserManagementDataSource,
} from "../../src/features/admin/data/userManagementDataSource.js";

const seed = vendorVerificationMock.vendors.find(
  vendor => vendor.id === "VND-005"
);

function profileOf(vendor) {
  return {
    storeName: vendor.storeName,
    address: vendor.address,
    description: vendor.description,
  };
}

function makeContext(accountStatus = "ACTIVE") {
  const vendor = {
    ...structuredClone(seed),
    accountStatus,
    verificationStatus: "SUSPENDED",
  };

  return {
    vendor,
    actor: {
      ...vendor.owner,
      role: "VENDOR",
      accountStatus,
    },
  };
}

function validate(
  changes = {},
  accountStatus = "ACTIVE",
  action = PROFILE_ACTION.UPDATE
) {
  const context = makeContext(accountStatus);

  return validateVendorProfileAction({
    ...context,
    action,
    profile: {
      ...profileOf(context.vendor),
      ...changes,
    },
    evidenceReference: "DEMO-C03-REVISED-EVIDENCE",
  });
}

function setup() {
  const integration =
    createMockDashboardIntegration({
      initialUsers: userManagementMock.users,
      initialVendors: vendorVerificationMock.vendors,
    });

  const workspace =
    integration.openAdminWorkspace(
      "DEMO-ADMIN-001"
    );

  const session =
    integration.openVendorSession(
      "USR-VND-005"
    );

  const vendor =
    createVendorProfileDataSource({
      mode: "MOCK",
      actor: session.actor,
      repository: session.repository,
      latencyMs: 0,
    });

  const admin =
    createVendorVerificationDataSource({
      mode: "MOCK",
      actor: workspace.actor,
      repository: workspace.vendorRepository,
      latencyMs: 0,
    });

  const users =
    createUserManagementDataSource({
      mode: "MOCK",
      actor: workspace.actor,
      repository: workspace.userRepository,
      latencyMs: 0,
    });

  async function update(changes = {}) {
    const current = await vendor.getProfile();

    return vendor.updateProfile({
      expectedVendor: current.vendor,
      profile: {
        ...profileOf(current.vendor),
        ...changes,
      },
    });
  }

  return {
    integration,
    workspace,
    session,
    vendor,
    admin,
    users,
    update,
  };
}

test("C03-01: Active owner can view suspended store", () => {
  const permissions =
    getVendorProfilePermissions(makeContext());

  assert.equal(permissions.canView, true);
});

test("C03-02: Active owner can edit suspended store", () => {
  const permissions =
    getVendorProfilePermissions(makeContext());

  assert.equal(permissions.canEdit, true);
});

test("C03-03: Suspended owner cannot edit suspended store", () => {
  const permissions =
    getVendorProfilePermissions(
      makeContext("SUSPENDED")
    );

  assert.equal(permissions.canEdit, false);
  assert.equal(permissions.canView, false);
});

test("C03-04: Suspended store remains business restricted", () => {
  const permissions =
    getVendorProfilePermissions(makeContext());

  assert.equal(
    permissions.businessEligible,
    false
  );
});

test("C03-05: Name correction preserves SUSPENDED", () => {
  const result = validate({
    storeName: "DEMO Corrected Suspended Store",
  });

  assert.equal(result.ok, true);
  assert.equal(result.nextStatus, "SUSPENDED");
});

test("C03-06: Address correction preserves SUSPENDED", () => {
  const result = validate({
    address: "Manyar, Surabaya, Jawa Timur",
  });

  assert.equal(result.ok, true);
  assert.equal(result.nextStatus, "SUSPENDED");
});

test("C03-07: Description correction preserves SUSPENDED", () => {
  const result = validate({
    description: "Corrected event procurement services.",
  });

  assert.equal(result.ok, true);
  assert.equal(result.nextStatus, "SUSPENDED");
});

test("C03-08: Protected verification field cannot be changed", () => {
  const result = validate({
    verificationStatus: "VERIFIED",
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, "PROTECTED_FIELD");
});

test("C03-09: Suspended store cannot resubmit verification", () => {
  const result = validate(
    {},
    "ACTIVE",
    PROFILE_ACTION.RESUBMIT
  );

  assert.equal(result.ok, false);
  assert.equal(result.code, "INVALID_TRANSITION");
});

test("C03-10: Suspended store cannot update evidence directly", () => {
  const result = validate(
    {},
    "ACTIVE",
    PROFILE_ACTION.UPDATE_EVIDENCE
  );

  assert.equal(result.ok, false);
  assert.equal(result.code, "INVALID_TRANSITION");
});

test("C03-11: Adapter allows suspended store profile correction", async () => {
  const s = setup();

  const result = await s.update({
    storeName: "DEMO C03 Corrected Store",
  });

  assert.equal(
    result.vendor.storeName,
    "DEMO C03 Corrected Store"
  );

  assert.equal(
    result.vendor.verificationStatus,
    "SUSPENDED"
  );

  assert.equal(
    result.permissions.businessEligible,
    false
  );
});

test("C03-12: Correction is visible to admin without reactivation", async () => {
  const s = setup();

  await s.update({
    description: "DEMO corrected production services.",
  });

  const current =
    await s.admin.getVendorDetail("VND-005");

  assert.equal(
    current.description,
    "DEMO corrected production services."
  );

  assert.equal(
    current.verificationStatus,
    "SUSPENDED"
  );

  assert.equal(current.accountStatus, "ACTIVE");
});

test("C03-13: Audit preserves suspended verification transition", async () => {
  const s = setup();

  const result = await s.update({
    storeName: "DEMO C03 Audit Correction",
  });

  assert.equal(
    result.auditRecord.action,
    PROFILE_ACTION.UPDATE
  );

  assert.equal(
    result.auditRecord.previousStatus,
    "SUSPENDED"
  );

  assert.equal(
    result.auditRecord.nextStatus,
    "SUSPENDED"
  );
});

test("C03-14: Suspended account still blocks profile correction", async () => {
  const s = setup();

  const before = await s.vendor.getProfile();

  const account =
    await s.users.getUserDetail("USR-VND-005");

  await s.users.suspendUser("USR-VND-005", {
    expectedVersion: account.user.version,
    reason: "DEMO C03 account protection.",
  });

  await assert.rejects(
    s.vendor.updateProfile({
      expectedVendor: before.vendor,
      profile: {
        ...profileOf(before.vendor),
        storeName: "DEMO Unauthorized Correction",
      },
    }),
    { code: "ACCOUNT_SUSPENDED" }
  );

  const current =
    s.workspace.vendorRepository.getVendor("VND-005");

  assert.equal(
    current.storeName,
    before.vendor.storeName
  );

  assert.equal(
    current.verificationStatus,
    "SUSPENDED"
  );
});

test("C03-15: Admin must review fresh profile before reinstatement", async () => {
  const s = setup();

  const oldReview =
    await s.admin.getVendorDetail("VND-005");

  await s.update({
    storeName: "DEMO Corrected During Review",
  });

  await assert.rejects(
    s.admin.reinstateVendor("VND-005", {
      expectedVendor: oldReview,
      expectedStatus: "SUSPENDED",
      evidenceReviewed: true,
    }),
    { code: "STATUS_CONFLICT" }
  );

  const fresh =
    await s.admin.getVendorDetail("VND-005");

  await s.admin.reinstateVendor("VND-005", {
    expectedVendor: fresh,
    expectedStatus: "SUSPENDED",
    evidenceReviewed: true,
  });

  const result = await s.vendor.getProfile();

  assert.equal(
    result.vendor.verificationStatus,
    "VERIFIED"
  );

  assert.equal(
    result.permissions.businessEligible,
    true
  );
});

test("C03-16: Invalid correction preserves store and audit history", async () => {
  const s = setup();

  const repository = s.workspace.vendorRepository;

  const before = repository.getVendor("VND-005");
  const history = repository.getAuditHistory("VND-005");
  const revision = repository.getRevision();

  await assert.rejects(
    s.update({ storeName: "" }),
    { code: "VALIDATION_ERROR" }
  );

  assert.deepEqual(
    repository.getVendor("VND-005"),
    before
  );

  assert.deepEqual(
    repository.getAuditHistory("VND-005"),
    history
  );

  assert.equal(
    repository.getRevision(),
    revision
  );
});
