import test from "node:test";
import assert from "node:assert/strict";

import {
  PROFILE_ACTION,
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

const baseProfile = Object.freeze({
  storeName: "DEMO Original Store",
  address: "Sukolilo, Surabaya, Jawa Timur",
  description: "Event equipment and production services.",
});

function makeVendor(status = "VERIFIED") {
  return {
    id: "DEMO-C02-001",
    ...baseProfile,
    owner: {
      id: "DEMO-OWNER-001",
      name: "DEMO Vendor",
      email: "vendor@example.com",
    },
    accountStatus: "ACTIVE",
    verificationStatus: status,
  };
}

function validate({
  status = "VERIFIED",
  accountStatus = "ACTIVE",
  changes = {},
} = {}) {
  const vendor = {
    ...makeVendor(status),
    accountStatus,
  };

  return validateVendorProfileAction({
    actor: {
      ...vendor.owner,
      role: "VENDOR",
      accountStatus,
    },
    vendor,
    action: PROFILE_ACTION.UPDATE,
    profile: {
      ...baseProfile,
      ...changes,
    },
  });
}

function profileOf(vendor) {
  return {
    storeName: vendor.storeName,
    address: vendor.address,
    description: vendor.description,
  };
}

function setup(userId = "USR-VND-002") {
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
    integration.openVendorSession(userId);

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

  async function update(changes = {}) {
    const before = await vendor.getProfile();

    return vendor.updateProfile({
      expectedVendor: before.vendor,
      profile: {
        ...profileOf(before.vendor),
        ...changes,
      },
    });
  }

  return {
    integration,
    workspace,
    vendor,
    admin,
    update,
  };
}

test("C02-01: Name change resets VERIFIED to PENDING", () => {
  const result = validate({
    changes: {
      storeName: "DEMO Revised Store",
    },
  });

  assert.equal(result.ok, true);
  assert.equal(result.nextStatus, "PENDING");
});

test("C02-02: Address change resets VERIFIED to PENDING", () => {
  const result = validate({
    changes: {
      address: "Manyar, Surabaya, Jawa Timur",
    },
  });

  assert.equal(result.ok, true);
  assert.equal(result.nextStatus, "PENDING");
});

test("C02-03: Name and address changes reset VERIFIED", () => {
  const result = validate({
    changes: {
      storeName: "DEMO New Store",
      address: "Manyar, Surabaya, Jawa Timur",
    },
  });

  assert.equal(result.ok, true);
  assert.equal(result.nextStatus, "PENDING");
});

test("C02-04: Description-only update preserves VERIFIED", async () => {
  const result = validate({
    changes: {
      description: "Updated event production services.",
    },
  });

  assert.equal(result.ok, true);
  assert.equal(result.nextStatus, "VERIFIED");

  const s = setup();

  const updated = await s.update({
    description: "Revised DEMO event procurement services.",
  });

  assert.equal(
    updated.vendor.verificationStatus,
    "VERIFIED"
  );

  assert.equal(
    updated.permissions.businessEligible,
    true
  );
});

test("C02-05: No-op update preserves VERIFIED", async () => {
  const result = validate();

  assert.equal(result.ok, true);
  assert.equal(result.nextStatus, "VERIFIED");

  const s = setup();
  const before = await s.vendor.getProfile();
  const updated = await s.update();

  assert.equal(
    updated.vendor.verificationStatus,
    "VERIFIED"
  );

  assert.deepEqual(
    profileOf(updated.vendor),
    profileOf(before.vendor)
  );
});

test("C02-06: Outer whitespace does not trigger reset", () => {
  const result = validate({
    changes: {
      storeName: `  ${baseProfile.storeName}  `,
      address: `  ${baseProfile.address}  `,
    },
  });

  assert.equal(result.ok, true);
  assert.equal(result.nextStatus, "VERIFIED");

  assert.equal(
    result.profile.storeName,
    baseProfile.storeName
  );

  assert.equal(
    result.profile.address,
    baseProfile.address
  );
});

test("C02-07: Material update preserves PENDING", () => {
  const result = validate({
    status: "PENDING",
    changes: {
      storeName: "DEMO Revised Pending Store",
    },
  });

  assert.equal(result.ok, true);
  assert.equal(result.nextStatus, "PENDING");
});

test("C02-08: Material update preserves REJECTED", () => {
  const result = validate({
    status: "REJECTED",
    changes: {
      storeName: "DEMO Revised Rejected Store",
    },
  });

  assert.equal(result.ok, true);
  assert.equal(result.nextStatus, "REJECTED");
});

test("C02-09: Suspended owner cannot update profile", () => {
  const result = validate({
    accountStatus: "SUSPENDED",
    changes: {
      storeName: "DEMO Unauthorized Update",
    },
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, "ACCOUNT_NOT_ACTIVE");
});

test("C02-10: Invalid profile cannot trigger transition", () => {
  const result = validate({
    changes: {
      storeName: "",
    },
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, "VALIDATION_ERROR");
  assert.equal(result.nextStatus, undefined);
});

test("C02-11: Material name update visible to A02", async () => {
  const s = setup();

  const updated = await s.update({
    storeName: "DEMO C02 Revised Store",
  });

  assert.equal(
    updated.vendor.verificationStatus,
    "PENDING"
  );

  const current =
    await s.admin.getVendorDetail("VND-002");

  assert.equal(
    current.storeName,
    "DEMO C02 Revised Store"
  );

  assert.equal(
    current.verificationStatus,
    "PENDING"
  );

  assert.equal(
    current.accountStatus,
    "ACTIVE"
  );
});

test("C02-12: Material address update restricts eligibility", async () => {
  const s = setup();

  const before = await s.vendor.getProfile();

  assert.equal(
    before.permissions.businessEligible,
    true
  );

  const updated = await s.update({
    address: before.vendor.address +
      ", DEMO relocated office",
  });

  assert.equal(
    updated.vendor.verificationStatus,
    "PENDING"
  );

  assert.equal(
    updated.permissions.businessEligible,
    false
  );

  const current = await s.vendor.getProfile();

  assert.equal(
    current.permissions.businessEligible,
    false
  );
});

test("C02-13: Stale admin review rejected after material update", async () => {
  const s = setup("USR-VND-001");

  const oldReview =
    await s.admin.getVendorDetail("VND-001");

  await s.update({
    storeName: "DEMO Changed During Review",
  });

  await assert.rejects(
    s.admin.approveVendor("VND-001", {
      expectedVendor: oldReview,
      expectedStatus: "PENDING",
      evidenceReviewed: true,
    }),
    { code: "STATUS_CONFLICT" }
  );

  const current =
    await s.admin.getVendorDetail("VND-001");

  assert.equal(
    current.verificationStatus,
    "PENDING"
  );
});

test("C02-14: Audit captures actual VERIFIED to PENDING transition", async () => {
  const s = setup();

  const result = await s.update({
    storeName: "DEMO Audit Material Change",
  });

  assert.equal(
    result.auditRecord.previousStatus,
    "VERIFIED"
  );

  assert.equal(
    result.auditRecord.nextStatus,
    "PENDING"
  );

  assert.equal(
    result.auditRecord.action,
    PROFILE_ACTION.UPDATE
  );

  const history =
    s.workspace.vendorRepository
      .getAuditHistory("VND-002");

  assert.equal(
    history.at(-1).nextStatus,
    "PENDING"
  );

  assert.equal(
    s.integration.getAccount("USR-VND-002")
      .accountStatus,
    "ACTIVE"
  );
});

test("C02-15: Failed update preserves profile and audit history", async () => {
  const s = setup();

  const repository =
    s.workspace.vendorRepository;

  const before =
    repository.getVendor("VND-002");

  const historyBefore =
    repository.getAuditHistory("VND-002");

  const revisionBefore =
    repository.getRevision();

  await assert.rejects(
    s.update({
      storeName: "",
    }),
    { code: "VALIDATION_ERROR" }
  );

  assert.deepEqual(
    repository.getVendor("VND-002"),
    before
  );

  assert.deepEqual(
    repository.getAuditHistory("VND-002"),
    historyBefore
  );

  assert.equal(
    repository.getRevision(),
    revisionBefore
  );
});
