import test from "node:test";
import assert from "node:assert/strict";

import {
  createMockDashboardIntegration
} from "../../src/features/dashboard-shared/data/mockDashboardIntegration.js";

import {
  createMockVendorRepository
} from "../../src/features/dashboard-shared/data/mockVendorRepository.js";

import {
  userManagementMock
} from "../../src/features/admin/mocks/userManagementMock.js";

import {
  vendorVerificationMock
} from "../../src/features/admin/mocks/vendorVerificationMock.js";

import {
  createVendorProfileDataSource
} from "../../src/features/vendor/data/vendorProfileDataSource.js";

import {
  createVendorVerificationDataSource
} from "../../src/features/admin/data/vendorVerificationDataSource.js";

import {
  createUserManagementDataSource
} from "../../src/features/admin/data/userManagementDataSource.js";

const ADMIN_ID = "DEMO-ADMIN-001";

const PROFILE = Object.freeze({
  storeName: "DEMO Ownership Test Store",
  address: "Sukolilo, Surabaya, Jawa Timur",
  description: "Event equipment and procurement services."
});

const CREATION = Object.freeze({
  profile: PROFILE,
  evidenceReference: "DEMO-C04-EVIDENCE"
});

function setup({ extraVendor = false } = {}) {
  const users = structuredClone(
    userManagementMock.users
  );

  if (extraVendor) {
    const user = structuredClone(
      users.find(u => u.id === "USR-VND-049")
    );

    users.push({
      ...user,
      id: "USR-VND-050",
      name: "Demo Vendor Fifty",
      email: "vendor050@example.com",
      accountStatus: "ACTIVE"
    });
  }

  const integration = createMockDashboardIntegration({
    initialUsers: users,
    initialVendors: vendorVerificationMock.vendors
  });

  const workspace =
    integration.openAdminWorkspace(ADMIN_ID);

  return {
    integration,
    workspace,
    adminRepo: workspace.vendorRepository,

    session(id) {
      return integration.openVendorSession(id);
    },

    userSource: createUserManagementDataSource({
      mode: "MOCK",
      actor: workspace.actor,
      repository: workspace.userRepository,
      latencyMs: 0
    }),

    adminSource: createVendorVerificationDataSource({
      mode: "MOCK",
      actor: workspace.actor,
      repository: workspace.vendorRepository,
      latencyMs: 0
    })
  };
}

function profileSource(session, repository = session.repository) {
  return createVendorProfileDataSource({
    mode: "MOCK",
    actor: session.actor,
    repository,
    latencyMs: 0
  });
}

function creationFixture(context, session) {
  const vendor = structuredClone(
    context.adminRepo.getVendor("VND-001")
  );

  delete vendor.id;

  vendor.owner = {
    id: session.actor.id,
    name: session.actor.name,
    email: session.actor.email
  };

  vendor.verificationStatus = "PENDING";
  vendor.accountStatus = "ACTIVE";

  return {
    vendor,
    auditRecord: {
      actorId: session.actor.id,
      actorRole: "VENDOR",
      action: "CREATE_PROFILE",
      previousStatus: null,
      nextStatus: "PENDING",
      timestamp: new Date().toISOString(),
      result: "SUCCESS"
    }
  };
}

function mutate(
  session,
  changes,
  action = "UPDATE_PROFILE",
  auditChanges = {}
) {
  const repository = session.repository;

  const current = repository.getVendorByOwnerId(
    session.actor.id
  );

  const nextVendor = {
    ...current,
    ...changes
  };

  return repository.commitVendorChange({
    vendorId: current.id,
    expectedVendor: current,
    nextVendor,
    auditRecord: {
      vendorId: current.id,
      actorId: session.actor.id,
      actorRole: "VENDOR",
      action,
      previousStatus: current.verificationStatus,
      nextStatus: nextVendor.verificationStatus,
      timestamp: new Date().toISOString(),
      result: "SUCCESS",
      ...auditChanges
    }
  });
}

function assertUnchanged(context, before) {
  assert.deepEqual(
    context.adminRepo.listVendors(),
    before
  );

  assert.equal(
    context.integration.getRevision(),
    0
  );

  for (const vendor of before) {
    assert.equal(
      context.adminRepo.getAuditHistory(vendor.id).length,
      0
    );
  }
}

async function suspendAccount(context, userId) {
  const detail = await context.userSource.getUserDetail(
    userId
  );

  await context.userSource.suspendUser(userId, {
    expectedVersion: detail.user.version,
    reason: "DEMO ownership regression."
  });
}

async function reactivateAccount(context, userId) {
  const detail = await context.userSource.getUserDetail(
    userId
  );

  await context.userSource.reactivateUser(userId, {
    expectedVersion: detail.user.version
  });
}

// Repository access and ownership

test("C04-01: Admin retains full vendor listing", () => {
  const context = setup();

  assert.equal(
    context.adminRepo.listVendors().length,
    48
  );
});

test("C04-02: Vendor listing contains only owned store", () => {
  const context = setup();
  const session = context.session("USR-VND-005");

  const stores = session.repository.listVendors();

  assert.equal(stores.length, 1);
  assert.equal(stores[0].id, "VND-005");
  assert.equal(stores[0].owner.id, session.actor.id);
});

test("C04-03: Vendor without store receives empty listing", () => {
  const context = setup();
  const session = context.session("USR-VND-049");

  assert.deepEqual(
    session.repository.listVendors(),
    []
  );
});

test("C04-04: Vendor can read owned store", () => {
  const context = setup();
  const session = context.session("USR-VND-005");

  const store = session.repository.getVendor("VND-005");

  assert.equal(store.owner.id, session.actor.id);

  assert.deepEqual(
    session.repository.getVendorByOwnerId(
      session.actor.id
    ),
    store
  );
});

test("C04-05: Returned records cannot mutate repository state", () => {
  const context = setup();
  const session = context.session("USR-VND-005");

  const original = context.adminRepo.getVendor("VND-005");

  const records = session.repository.listVendors();

  try {
    records[0].storeName = "Unauthorized local edit";
    records[0].owner.name = "Unauthorized owner edit";
  } catch (error) {
    assert.ok(error instanceof TypeError);
  }

  assert.deepEqual(
    context.adminRepo.getVendor("VND-005"),
    original
  );
});

// Cross-owner access protection

test("C04-06: Cross-owner store lookup denied", () => {
  const context = setup();
  const session = context.session("USR-VND-005");

  assert.throws(
    () => session.repository.getVendor("VND-001"),
    { code: "FORBIDDEN" }
  );
});

test("C04-07: Cross-owner owner lookup denied", () => {
  const context = setup();
  const session = context.session("USR-VND-005");

  assert.throws(
    () => session.repository.getVendorByOwnerId(
      "USR-VND-001"
    ),
    { code: "FORBIDDEN" }
  );
});

test("C04-08: Cross-owner audit access denied", () => {
  const context = setup();
  const session = context.session("USR-VND-005");

  assert.throws(
    () => session.repository.getAuditHistory("VND-001"),
    { code: "FORBIDDEN" }
  );
});

test("C04-09: Cross-owner mutation denied without side effects", () => {
  const context = setup();
  const session = context.session("USR-VND-005");

  const before = context.adminRepo.listVendors();
  const other = context.adminRepo.getVendor("VND-001");

  assert.throws(
    () => session.repository.commitVendorChange({
      vendorId: other.id,
      expectedVendor: other,
      nextVendor: {
        ...other,
        storeName: "Unauthorized edit"
      },
      auditRecord: {
        vendorId: other.id,
        actorId: session.actor.id,
        actorRole: "VENDOR",
        action: "UPDATE_PROFILE"
      }
    }),
    { code: "FORBIDDEN" }
  );

  assertUnchanged(context, before);
});

test("C04-10: Cross-owner profile creation denied", () => {
  const context = setup();
  const session = context.session("USR-VND-049");

  const before = context.adminRepo.listVendors();

  const fixture = creationFixture(context, session);

  fixture.vendor.owner.id = "USR-VND-001";

  assert.throws(
    () => session.repository.createVendor(fixture),
    { code: "FORBIDDEN" }
  );

  assertUnchanged(context, before);
});

// Profile creation and internal ID allocation

test("C04-11: Vendor cannot assign store ID", () => {
  const context = setup();
  const session = context.session("USR-VND-049");

  const fixture = creationFixture(context, session);

  fixture.vendor.id = "VND-999";

  assert.throws(
    () => session.repository.createVendor(fixture),
    { code: "FORBIDDEN" }
  );

  assert.equal(context.integration.getRevision(), 0);
});

test("C04-12: Vendor cannot assign audit vendor ID", () => {
  const context = setup();
  const session = context.session("USR-VND-049");

  const fixture = creationFixture(context, session);

  fixture.auditRecord.vendorId = "VND-001";

  assert.throws(
    () => session.repository.createVendor(fixture),
    { code: "FORBIDDEN" }
  );

  assert.equal(context.integration.getRevision(), 0);
});

test("C04-13: Vendor cannot create VERIFIED store", () => {
  const context = setup();
  const session = context.session("USR-VND-049");

  const fixture = creationFixture(context, session);

  fixture.vendor.verificationStatus = "VERIFIED";

  assert.throws(
    () => session.repository.createVendor(fixture),
    { code: "FORBIDDEN" }
  );

  assert.equal(context.integration.getRevision(), 0);
});

test("C04-14: Adapter creates profile without listing dependency", async () => {
  const context = setup();
  const session = context.session("USR-VND-049");

  const { listVendors, ...repository } = session.repository;

  assert.equal(repository.listVendors, undefined);

  const source = profileSource(
    session,
    Object.freeze(repository)
  );

  const before = await source.getProfile();

  assert.equal(before.vendor, null);
  assert.equal(before.permissions.canCreate, true);

  const result = await source.createProfile(CREATION);

  assert.equal(result.vendor.id, "VND-049");
  assert.equal(result.vendor.owner.id, session.actor.id);
  assert.equal(result.vendor.verificationStatus, "PENDING");
  assert.equal(result.permissions.businessEligible, false);

  assert.equal(
    result.auditRecord.vendorId,
    result.vendor.id
  );

  assert.equal(
    context.adminRepo.getAuditHistory("VND-049").length,
    1
  );

  assert.equal(context.adminRepo.listVendors().length, 49);
  assert.equal(session.repository.listVendors().length, 1);
});

test("C04-15: Raw repository allocates IDs and rejects duplicate owners", () => {
  const context = setup();
  const session = context.session("USR-VND-049");

  const repository = createMockVendorRepository({
    initialVendors: vendorVerificationMock.vendors
  });

  const fixture = creationFixture(context, session);

  const result = repository.createVendor(fixture);

  assert.equal(result.vendor.id, "VND-049");
  assert.equal(result.auditRecord.vendorId, "VND-049");

  assert.throws(
    () => repository.createVendor(fixture),
    { code: "DUPLICATE_OWNER" }
  );

  const injected = structuredClone(fixture);

  injected.vendor.owner.id = "USR-VND-050";
  injected.auditRecord.actorId = "USR-VND-050";
  injected.auditRecord.vendorId = "VND-001";

  assert.throws(
    () => repository.createVendor(injected),
    { code: "INVALID_AUDIT_RECORD" }
  );

  assert.equal(repository.listVendors().length, 49);
  assert.equal(repository.getRevision(), 1);
});

// Direct mutation protection

test("C04-16: Suspended vendor cannot self-reactivate", () => {
  const context = setup();
  const session = context.session("USR-VND-005");

  const before = context.adminRepo.listVendors();

  assert.throws(
    () => mutate(session, {
      verificationStatus: "VERIFIED"
    }),
    { code: "FORBIDDEN" }
  );

  assertUnchanged(context, before);
});

test("C04-17: Pending or rejected vendor cannot self-approve", () => {
  const context = setup();
  const before = context.adminRepo.listVendors();

  for (const id of ["USR-VND-001", "USR-VND-004"]) {
    assert.throws(
      () => mutate(context.session(id), {
        verificationStatus: "VERIFIED"
      }),
      { code: "FORBIDDEN" }
    );
  }

  assertUnchanged(context, before);
});

test("C04-18: Suspended vendor cannot resubmit", () => {
  const context = setup();
  const session = context.session("USR-VND-005");

  assert.throws(
    () => mutate(
      session,
      { verificationStatus: "PENDING" },
      "RESUBMIT_VERIFICATION"
    ),
    { code: "FORBIDDEN" }
  );
});

test("C04-19: Administrator and unknown actions denied", () => {
  const context = setup();
  const session = context.session("USR-VND-001");

  const before = context.adminRepo.listVendors();

  for (const action of [
    "APPROVE",
    "REINSTATE",
    "REJECT",
    "SUSPEND",
    "UNKNOWN_ACTION",
    "constructor",
    "toString"
  ]) {
    assert.throws(
      () => mutate(
        session,
        { description: "DEMO changed description." },
        action
      ),
      { code: "FORBIDDEN" }
    );
  }

  assertUnchanged(context, before);
});

test("C04-20: Forged actor role and audit transition denied", () => {
  const context = setup();
  const session = context.session("USR-VND-001");

  const before = context.adminRepo.listVendors();

  assert.throws(
    () => mutate(
      session,
      { description: "DEMO updated description." },
      "UPDATE_PROFILE",
      { actorRole: "ADMIN" }
    ),
    { code: "FORBIDDEN" }
  );

  assert.throws(
    () => mutate(
      session,
      { description: "DEMO updated description." },
      "UPDATE_PROFILE",
      { nextStatus: "VERIFIED" }
    ),
    { code: "INVALID_AUDIT_RECORD" }
  );

  assertUnchanged(context, before);
});

test("C04-21: Material changes cannot retain VERIFIED status", () => {
  const context = setup();
  const session = context.session("USR-VND-002");

  const before = context.adminRepo.listVendors();

  for (const changes of [
    { storeName: "DEMO Material Name" },
    { address: "DEMO Material Address" }
  ]) {
    assert.throws(
      () => mutate(session, changes),
      { code: "FORBIDDEN" }
    );
  }

  assertUnchanged(context, before);
});

test("C04-22: Description-only changes cannot falsely reset verification", () => {
  const context = setup();
  const session = context.session("USR-VND-002");

  const before = context.adminRepo.listVendors();

  assert.throws(
    () => mutate(session, {
      description: "DEMO description-only update.",
      verificationStatus: "PENDING"
    }),
    { code: "FORBIDDEN" }
  );

  assertUnchanged(context, before);
});

test("C04-23: Legitimate vendor and admin transitions remain available", async () => {
  const context = setup();

  const suspended = profileSource(
    context.session("USR-VND-005")
  );

  const before = await suspended.getProfile();

  const corrected = await suspended.updateProfile({
    expectedVendor: before.vendor,
    profile: PROFILE
  });

  assert.equal(
    corrected.vendor.verificationStatus,
    "SUSPENDED"
  );

  const adminDetail =
    await context.adminSource.getVendorDetail("VND-005");

  await context.adminSource.reinstateVendor("VND-005", {
    expectedVendor: adminDetail,
    expectedStatus: "SUSPENDED",
    evidenceReviewed: true
  });

  const reinstated = await suspended.getProfile();

  assert.equal(
    reinstated.vendor.verificationStatus,
    "VERIFIED"
  );

  assert.equal(
    reinstated.permissions.businessEligible,
    true
  );

  const verified = profileSource(
    context.session("USR-VND-002")
  );

  const verifiedBefore = await verified.getProfile();

  const material = await verified.updateProfile({
    expectedVendor: verifiedBefore.vendor,
    profile: {
      ...PROFILE,
      storeName: "DEMO Revised Material Store"
    }
  });

  assert.equal(
    material.vendor.verificationStatus,
    "PENDING"
  );

  const rejected = profileSource(
    context.session("USR-VND-004")
  );

  const rejectedBefore = await rejected.getProfile();

  const resubmitted = await rejected.resubmitVerification({
    expectedVendor: rejectedBefore.vendor,
    evidenceReference: "DEMO-C04-RESUBMISSION"
  });

  assert.equal(
    resubmitted.vendor.verificationStatus,
    "PENDING"
  );
});

// Concurrency and data integrity

test("C04-24: Concurrent creation assigns unique store and audit IDs", async () => {
  const context = setup({ extraVendor: true });

  const first = context.session("USR-VND-049");
  const second = context.session("USR-VND-050");

  const results = await Promise.all([
    profileSource(first).createProfile(CREATION),
    profileSource(second).createProfile(CREATION)
  ]);

  assert.deepEqual(
    results.map(r => r.vendor.id).sort(),
    ["VND-049", "VND-050"]
  );

  assert.notEqual(
    results[0].auditRecord.id,
    results[1].auditRecord.id
  );

  for (const result of results) {
    assert.equal(
      result.auditRecord.vendorId,
      result.vendor.id
    );

    assert.equal(
      context.adminRepo.getAuditHistory(result.vendor.id).length,
      1
    );
  }

  assert.equal(context.adminRepo.listVendors().length, 50);
});

test("C04-25: Concurrently created stores remain owner-isolated", async () => {
  const context = setup({ extraVendor: true });

  const first = context.session("USR-VND-049");
  const second = context.session("USR-VND-050");

  const [a, b] = await Promise.all([
    profileSource(first).createProfile(CREATION),
    profileSource(second).createProfile(CREATION)
  ]);

  assert.equal(first.repository.listVendors().length, 1);
  assert.equal(second.repository.listVendors().length, 1);

  assert.equal(a.vendor.owner.id, first.actor.id);
  assert.equal(b.vendor.owner.id, second.actor.id);

  assert.throws(
    () => first.repository.getVendor(b.vendor.id),
    { code: "FORBIDDEN" }
  );

  assert.throws(
    () => second.repository.getVendor(a.vendor.id),
    { code: "FORBIDDEN" }
  );
});

test("C04-26: Same-owner concurrent creation produces only one store", async () => {
  const context = setup();
  const session = context.session("USR-VND-049");
  const source = profileSource(session);

  const results = await Promise.allSettled([
    source.createProfile(CREATION),
    source.createProfile(CREATION)
  ]);

  const successes = results.filter(
    r => r.status === "fulfilled"
  );

  const failures = results.filter(
    r => r.status === "rejected"
  );

  assert.equal(successes.length, 1);
  assert.equal(failures.length, 1);

  assert.ok(
    ["PROFILE_ALREADY_EXISTS", "DUPLICATE_OWNER"]
      .includes(failures[0].reason.code)
  );

  assert.equal(context.adminRepo.listVendors().length, 49);
  assert.equal(session.repository.listVendors().length, 1);

  assert.equal(
    context.adminRepo.getAuditHistory("VND-049").length,
    1
  );
});

test("C04-27: Shared operations preserve original mock seeds", async () => {
  const usersBefore = structuredClone(
    userManagementMock.users
  );

  const vendorsBefore = structuredClone(
    vendorVerificationMock.vendors
  );

  const context = setup({ extraVendor: true });

  await profileSource(
    context.session("USR-VND-049")
  ).createProfile(CREATION);

  await suspendAccount(context, "USR-VND-002");
  await reactivateAccount(context, "USR-VND-002");

  assert.deepEqual(userManagementMock.users, usersBefore);

  assert.deepEqual(
    vendorVerificationMock.vendors,
    vendorsBefore
  );
});

// Account suspension and session revocation

test("C04-28: Suspended account cannot read or modify owned store", async () => {
  const context = setup();
  const session = context.session("USR-VND-002");

  const source = profileSource(session);
  const before = await source.getProfile();

  await suspendAccount(context, session.actor.id);

  for (const operation of [
    () => session.repository.listVendors(),
    () => session.repository.getVendor("VND-002"),
    () => session.repository.getVendorByOwnerId(
      session.actor.id
    ),
    () => session.repository.getAuditHistory("VND-002")
  ]) {
    assert.throws(
      operation,
      { code: "ACCOUNT_SUSPENDED" }
    );
  }

  await assert.rejects(
    source.updateProfile({
      expectedVendor: before.vendor,
      profile: PROFILE
    }),
    { code: "ACCOUNT_SUSPENDED" }
  );

  const store = context.adminRepo.getVendor("VND-002");

  assert.equal(store.accountStatus, "SUSPENDED");
  assert.equal(store.verificationStatus, "VERIFIED");
  assert.equal(store.storeName, before.vendor.storeName);

  assert.equal(
    context.adminRepo.getAuditHistory("VND-002").length,
    0
  );
});

test("C04-29: Reactivation does not restore revoked session", async () => {
  const context = setup();
  const session = context.session("USR-VND-002");

  const source = profileSource(session);

  await suspendAccount(context, session.actor.id);
  await reactivateAccount(context, session.actor.id);

  assert.throws(
    () => session.repository.listVendors(),
    { code: "SESSION_REVOKED" }
  );

  await assert.rejects(
    source.getProfile(),
    { code: "SESSION_REVOKED" }
  );
});

test("C04-30: Fresh session restores owned access without cross-owner leakage", async () => {
  const context = setup();

  const existing = context.session("USR-VND-002");
  const other = context.session("USR-VND-005");

  await suspendAccount(context, existing.actor.id);
  await reactivateAccount(context, existing.actor.id);

  const fresh = context.session(existing.actor.id);

  const stores = fresh.repository.listVendors();

  assert.equal(stores.length, 1);
  assert.equal(stores[0].id, "VND-002");

  const profile = await profileSource(fresh).getProfile();

  assert.equal(profile.permissions.businessEligible, true);

  assert.throws(
    () => fresh.repository.getVendor("VND-001"),
    { code: "FORBIDDEN" }
  );

  assert.equal(other.repository.listVendors().length, 1);
  assert.equal(context.adminRepo.listVendors().length, 48);
});
