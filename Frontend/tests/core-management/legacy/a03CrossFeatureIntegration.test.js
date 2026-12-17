import test from "node:test";
import assert from "node:assert/strict";

import {
  userManagementMock,
} from "../../../src/features/admin/mocks/userManagementMock.js";

import {
  vendorVerificationMock,
} from "../../../src/features/admin/mocks/vendorVerificationMock.js";

import {
  createMockDashboardIntegration,
} from "../../../src/features/dashboard-shared/data/mockDashboardIntegration.js";

import {
  createUserManagementDataSource,
} from "../../../src/features/admin/data/userManagementDataSource.js";

import {
  createVendorVerificationDataSource,
} from "../../../src/features/admin/data/vendorVerificationDataSource.js";

import {
  createVendorProfileDataSource,
} from "../../../src/features/vendor/data/vendorProfileDataSource.js";

const seedUsers =
  JSON.stringify(userManagementMock.users);

const seedVendors =
  JSON.stringify(vendorVerificationMock.vendors);

const verifiedId = "USR-VND-002";
const verifiedStoreId = "VND-002";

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

  const userSource =
    createUserManagementDataSource({
      mode: "MOCK",
      actor: workspace.actor,
      repository: workspace.userRepository,
      latencyMs: 0,
    });

  const adminSource =
    createVendorVerificationDataSource({
      mode: "MOCK",
      actor: workspace.actor,
      repository: workspace.vendorRepository,
      latencyMs: 0,
    });

  function vendorSource(userId) {
    const session =
      integration.openVendorSession(userId);

    return createVendorProfileDataSource({
      mode: "MOCK",
      actor: session.actor,
      repository: session.repository,
      latencyMs: 0,
    });
  }

  async function suspend(userId = verifiedId) {
    const detail =
      await userSource.getUserDetail(userId);

    return userSource.suspendUser(userId, {
      expectedVersion: detail.user.version,
      reason: "DEMO integration review.",
    });
  }

  async function reactivate(userId = verifiedId) {
    const detail =
      await userSource.getUserDetail(userId);

    return userSource.reactivateUser(userId, {
      expectedVersion: detail.user.version,
    });
  }

  return {
    integration,
    workspace,
    userSource,
    adminSource,
    vendorSource,
    suspend,
    reactivate,
  };
}

const profile = {
  storeName: "DEMO Integration Store",
  address: "Sukolilo, Surabaya, Jawa Timur",
  description: "Event procurement services for campus activities.",
};

const tests = [

  ["All three data sources initialize", async () => {
    const s = setup();

    assert.ok(s.userSource);
    assert.ok(s.adminSource);
    assert.ok(s.vendorSource(verifiedId));
  }],

  ["Initial account and store state preserved", async () => {
    const s = setup();

    const user = await s.userSource.getUserDetail(
      verifiedId
    );

    const store = await s.adminSource.getVendorDetail(
      verifiedStoreId
    );

    assert.equal(user.user.accountStatus, "ACTIVE");
    assert.equal(store.accountStatus, "ACTIVE");
    assert.equal(store.verificationStatus, "VERIFIED");
  }],

  ["Account suspension visible to A02", async () => {
    const s = setup();

    await s.suspend();

    const store = await s.adminSource.getVendorDetail(
      verifiedStoreId
    );

    assert.equal(store.accountStatus, "SUSPENDED");
  }],

  ["Account suspension preserves verification", async () => {
    const s = setup();

    await s.suspend();

    const store = await s.adminSource.getVendorDetail(
      verifiedStoreId
    );

    assert.equal(store.verificationStatus, "VERIFIED");
  }],

  ["Suspended account cannot start vendor session", async () => {
    const s = setup();

    await s.suspend();

    assert.throws(
      () => s.vendorSource(verifiedId),
      { code: "ACCOUNT_SUSPENDED" }
    );
  }],

  ["Existing vendor session loses profile access", async () => {
    const s = setup();
    const vendor = s.vendorSource(verifiedId);

    await s.suspend();

    await assert.rejects(
      vendor.getProfile()
    );
  }],

  ["Existing session cannot mutate suspended account", async () => {
    const s = setup();
    const vendor = s.vendorSource(verifiedId);

    const before = await vendor.getProfile();

    await s.suspend();

    await assert.rejects(
      vendor.updateProfile({
        expectedVendor: before.vendor,
        profile,
      })
    );

    const store = await s.adminSource.getVendorDetail(
      verifiedStoreId
    );

    assert.equal(
      store.storeName,
      before.vendor.storeName
    );
  }],

  ["Reactivation updates A02 account projection", async () => {
    const s = setup();

    await s.suspend();
    await s.reactivate();

    const store = await s.adminSource.getVendorDetail(
      verifiedStoreId
    );

    assert.equal(store.accountStatus, "ACTIVE");
    assert.equal(store.verificationStatus, "VERIFIED");
  }],

  ["Old vendor session remains invalid after reactivation", async () => {
    const s = setup();
    const vendor = s.vendorSource(verifiedId);

    await s.suspend();
    await s.reactivate();

    await assert.rejects(
      vendor.getProfile()
    );
  }],

  ["New vendor session restores business eligibility", async () => {
    const s = setup();

    await s.suspend();
    await s.reactivate();

    const vendor = s.vendorSource(verifiedId);

    const result = await vendor.getProfile();

    assert.equal(
      result.permissions.businessEligible,
      true
    );
  }],

  ["Store suspension preserves account status", async () => {
    const s = setup();

    const snapshot =
      await s.adminSource.getVendorDetail(
        verifiedStoreId
      );

    await s.adminSource.suspendVendor(
      verifiedStoreId,
      {
        expectedStatus: "VERIFIED",
        expectedVendor: snapshot,
        reason: "DEMO store review.",
      }
    );

    const user = await s.userSource.getUserDetail(
      verifiedId
    );

    const store = await s.adminSource.getVendorDetail(
      verifiedStoreId
    );

    assert.equal(user.user.accountStatus, "ACTIVE");
    assert.equal(store.verificationStatus, "SUSPENDED");
  }],

  ["Student suspension does not change vendor records", async () => {
    const s = setup();

    const before =
      s.workspace.vendorRepository.listVendors();

    await s.suspend("USR-STD-001");

    const after =
      s.workspace.vendorRepository.listVendors();

    assert.deepEqual(after, before);
  }],

  ["Suspended vendor without store cannot create profile", async () => {
    const s = setup();

    const vendor =
      s.vendorSource("USR-VND-049");

    await s.suspend("USR-VND-049");

    await assert.rejects(
      vendor.createProfile({
        profile,
        evidenceReference:
          "DEMO-EVIDENCE-NEW-049",
      })
    );

    assert.equal(
      s.workspace.vendorRepository
        .getVendorByOwnerId("USR-VND-049"),
      null
    );
  }],

  ["Active vendor without store can create own profile", async () => {
    const s = setup();

    const vendor =
      s.vendorSource("USR-VND-049");

    await vendor.createProfile({
      profile,
      evidenceReference:
        "DEMO-EVIDENCE-NEW-049",
    });

    const created =
      s.workspace.vendorRepository
        .getVendorByOwnerId("USR-VND-049");

    assert.ok(created);
    assert.equal(created.owner.id, "USR-VND-049");
    assert.equal(created.verificationStatus, "PENDING");
    assert.equal(created.accountStatus, "ACTIVE");
  }],

  ["Old admin vendor review rejected after account status cycle", async () => {
    const s = setup();

    const snapshot =
      await s.adminSource.getVendorDetail("VND-001");

    await s.suspend("USR-VND-001");
    await s.reactivate("USR-VND-001");

    await assert.rejects(
      s.adminSource.approveVendor("VND-001", {
        expectedStatus: "PENDING",
        expectedVendor: snapshot,
        evidenceReviewed: true,
      }),
      { code: "STATUS_CONFLICT" }
    );
  }],

  ["Cross-feature subscriptions receive account changes", async () => {
    const s = setup();

    let calls = 0;

    const unsubscribe =
      s.adminSource.subscribe(() => calls++);

    await s.suspend();

    unsubscribe();

    assert.equal(calls, 1);
  }],

  ["Blocked vendor mutation does not create audit activity", async () => {
    const s = setup();

    const vendor =
      s.vendorSource(verifiedId);

    const before = await vendor.getProfile();

    const auditBefore =
      s.workspace.vendorRepository
        .getAuditHistory(verifiedStoreId).length;

    await s.suspend();

    await assert.rejects(
      vendor.updateProfile({
        profile,
        expectedVendor: before.vendor,
      })
    );

    const auditAfter =
      s.workspace.vendorRepository
        .getAuditHistory(verifiedStoreId).length;

    assert.equal(auditAfter, auditBefore);
  }],

  ["Independent workspaces and original seeds preserved", async () => {
    const first = setup();
    const second = setup();

    await first.suspend();

    assert.equal(
      second.integration.getAccount(verifiedId)
        .accountStatus,
      "ACTIVE"
    );

    assert.equal(
      JSON.stringify(userManagementMock.users),
      seedUsers
    );

    assert.equal(
      JSON.stringify(vendorVerificationMock.vendors),
      seedVendors
    );
  }],

];

assert.equal(
  tests.length,
  18,
  "Unexpected migrated test count."
);

for (const [name, run] of tests) {
  test(name, async () => {
    await run();
  });
}
