import test from "node:test";
import assert from "node:assert/strict";

import {
  validateVerificationAction,
} from "../../src/features/admin/domain/vendorVerificationRules.js";

import {
  userManagementMock,
} from "../../src/features/admin/mocks/userManagementMock.js";

import {
  vendorVerificationMock,
} from "../../src/features/admin/mocks/vendorVerificationMock.js";

import {
  createMockDashboardIntegration,
} from "../../src/features/dashboard-shared/data/mockDashboardIntegration.js";

import {
  createUserManagementDataSource,
} from "../../src/features/admin/data/userManagementDataSource.js";

import {
  createVendorVerificationDataSource,
} from "../../src/features/admin/data/vendorVerificationDataSource.js";

function makeVendor({
  accountStatus = "ACTIVE",
  verificationStatus = "PENDING",
} = {}) {
  return {
    id: "DEMO-CMR-001",
    accountStatus,
    verificationStatus,
    evidence: {
      available: true,
      reference: "DEMO-EVIDENCE-CMR-001",
    },
  };
}

function validate({
  accountStatus = "ACTIVE",
  verificationStatus = "PENDING",
  action = "APPROVE",
  actorRole = "ADMIN",
  reason = "",
  evidenceReviewed = true,
} = {}) {
  return validateVerificationAction({
    vendor: makeVendor({
      accountStatus,
      verificationStatus,
    }),
    action,
    actorRole,
    reason,
    evidenceReviewed,
  });
}

function setup({
  verificationLatencyMs = 0,
} = {}) {
  const integration =
    createMockDashboardIntegration({
      initialUsers: userManagementMock.users,
      initialVendors: vendorVerificationMock.vendors,
    });

  const workspace =
    integration.openAdminWorkspace(
      "DEMO-ADMIN-001"
    );

  const userSource =
    createUserManagementDataSource({
      mode: "MOCK",
      actor: workspace.actor,
      repository: workspace.userRepository,
      latencyMs: 0,
    });

  const verificationSource =
    createVendorVerificationDataSource({
      mode: "MOCK",
      actor: workspace.actor,
      repository: workspace.vendorRepository,
      latencyMs: verificationLatencyMs,
    });

  async function suspend(userId) {
    const detail =
      await userSource.getUserDetail(userId);

    return userSource.suspendUser(userId, {
      expectedVersion: detail.user.version,
      reason: "DEMO CMR account protection.",
    });
  }

  async function reactivate(userId) {
    const detail =
      await userSource.getUserDetail(userId);

    return userSource.reactivateUser(userId, {
      expectedVersion: detail.user.version,
    });
  }

  return {
    workspace,
    verificationSource,
    suspend,
    reactivate,
  };
}

test("C01-01: APPROVE allows active owner", () => {
  const result = validate();

  assert.equal(result.ok, true);
  assert.equal(result.nextStatus, "VERIFIED");
});

test("C01-02: APPROVE rejects suspended owner", () => {
  const result = validate({
    accountStatus: "SUSPENDED",
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, "ACCOUNT_NOT_ACTIVE");
  assert.equal(result.nextStatus, null);
});

test("C01-03: REINSTATE allows active owner", () => {
  const result = validate({
    action: "REINSTATE",
    verificationStatus: "SUSPENDED",
  });

  assert.equal(result.ok, true);
  assert.equal(result.nextStatus, "VERIFIED");
});

test("C01-04: REINSTATE rejects suspended owner", () => {
  const result = validate({
    action: "REINSTATE",
    accountStatus: "SUSPENDED",
    verificationStatus: "SUSPENDED",
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, "ACCOUNT_NOT_ACTIVE");
});

test("C01-05: REJECT remains available", () => {
  const result = validate({
    action: "REJECT",
    accountStatus: "SUSPENDED",
    reason: "DEMO rejection review.",
  });

  assert.equal(result.ok, true);
  assert.equal(result.nextStatus, "REJECTED");
});

test("C01-06: SUSPEND remains available", () => {
  const result = validate({
    action: "SUSPEND",
    accountStatus: "SUSPENDED",
    verificationStatus: "VERIFIED",
    reason: "DEMO store suspension.",
  });

  assert.equal(result.ok, true);
  assert.equal(result.nextStatus, "SUSPENDED");
});

test("C01-07: Evidence review is still required", () => {
  const result = validate({
    evidenceReviewed: false,
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, "EVIDENCE_NOT_REVIEWED");
});

test("C01-08: Non-admin cannot approve", () => {
  const result = validate({
    actorRole: "VENDOR",
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, "FORBIDDEN");
});

test("C01-09: Adapter blocks suspended-owner approval", async () => {
  const s = setup();

  await s.suspend("USR-VND-001");

  const snapshot =
    await s.verificationSource.getVendorDetail(
      "VND-001"
    );

  assert.equal(snapshot.accountStatus, "SUSPENDED");

  await assert.rejects(
    s.verificationSource.approveVendor("VND-001", {
      expectedStatus: "PENDING",
      expectedVendor: snapshot,
      evidenceReviewed: true,
    }),
    { code: "ACCOUNT_NOT_ACTIVE" }
  );
});

test("C01-10: Adapter blocks suspended-owner reinstatement", async () => {
  const s = setup();

  await s.suspend("USR-VND-005");

  const snapshot =
    await s.verificationSource.getVendorDetail(
      "VND-005"
    );

  assert.equal(
    snapshot.verificationStatus,
    "SUSPENDED"
  );

  await assert.rejects(
    s.verificationSource.reinstateVendor("VND-005", {
      expectedStatus: "SUSPENDED",
      expectedVendor: snapshot,
      evidenceReviewed: true,
    }),
    { code: "ACCOUNT_NOT_ACTIVE" }
  );
});

test("C01-11: Failed approval preserves store and audit history", async () => {
  const s = setup();

  await s.suspend("USR-VND-001");

  const repository = s.workspace.vendorRepository;

  const before =
    repository.getVendor("VND-001");

  const historyBefore =
    repository.getAuditHistory("VND-001");

  const revisionBefore =
    repository.getRevision();

  const snapshot =
    await s.verificationSource.getVendorDetail(
      "VND-001"
    );

  await assert.rejects(
    s.verificationSource.approveVendor("VND-001", {
      expectedStatus: "PENDING",
      expectedVendor: snapshot,
      evidenceReviewed: true,
    }),
    { code: "ACCOUNT_NOT_ACTIVE" }
  );

  assert.deepEqual(
    repository.getVendor("VND-001"),
    before
  );

  assert.deepEqual(
    repository.getAuditHistory("VND-001"),
    historyBefore
  );

  assert.equal(
    repository.getRevision(),
    revisionBefore
  );
});

test("C01-12: Fresh approval succeeds after account reactivation", async () => {
  const s = setup();

  await s.suspend("USR-VND-001");
  await s.reactivate("USR-VND-001");

  const snapshot =
    await s.verificationSource.getVendorDetail(
      "VND-001"
    );

  await s.verificationSource.approveVendor("VND-001", {
    expectedStatus: "PENDING",
    expectedVendor: snapshot,
    evidenceReviewed: true,
  });

  const current =
    await s.verificationSource.getVendorDetail(
      "VND-001"
    );

  assert.equal(current.accountStatus, "ACTIVE");
  assert.equal(
    current.verificationStatus,
    "VERIFIED"
  );
});

test("C01-13: Fresh reinstatement succeeds after account reactivation", async () => {
  const s = setup();

  await s.suspend("USR-VND-005");
  await s.reactivate("USR-VND-005");

  const snapshot =
    await s.verificationSource.getVendorDetail(
      "VND-005"
    );

  await s.verificationSource.reinstateVendor("VND-005", {
    expectedStatus: "SUSPENDED",
    expectedVendor: snapshot,
    evidenceReviewed: true,
  });

  const current =
    await s.verificationSource.getVendorDetail(
      "VND-005"
    );

  assert.equal(current.accountStatus, "ACTIVE");
  assert.equal(
    current.verificationStatus,
    "VERIFIED"
  );
});

test("C01-14: Account suspension during pending approval blocks mutation", async () => {
  const s = setup({
    verificationLatencyMs: 300,
  });

  const repository = s.workspace.vendorRepository;

  const historyBefore =
    repository.getAuditHistory("VND-001");

  const pendingApproval =
    s.verificationSource.approveVendor("VND-001", {
      expectedStatus: "PENDING",
      evidenceReviewed: true,
    });

  const rejection = assert.rejects(
    pendingApproval,
    { code: "ACCOUNT_NOT_ACTIVE" }
  );

  await s.suspend("USR-VND-001");
  await rejection;

  const current =
    repository.getVendor("VND-001");

  assert.equal(current.accountStatus, "SUSPENDED");
  assert.equal(current.verificationStatus, "PENDING");

  assert.deepEqual(
    repository.getAuditHistory("VND-001"),
    historyBefore
  );
});
