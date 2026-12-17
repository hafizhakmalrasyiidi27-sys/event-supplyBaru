import test from "node:test";
import assert from "node:assert/strict";

import {
  vendorVerificationMock,
} from "../../../src/features/admin/mocks/vendorVerificationMock.js";

import {
  createMockVendorRepository,
} from "../../../src/features/dashboard-shared/data/mockVendorRepository.js";

import {
  createVendorVerificationDataSource,
} from "../../../src/features/admin/data/vendorVerificationDataSource.js";

import {
  createVendorProfileDataSource,
} from "../../../src/features/vendor/data/vendorProfileDataSource.js";

const vendors = vendorVerificationMock.vendors;

const profile = {
  storeName: "DEMO Updated Event Store",
  address: "Sukolilo, Surabaya, Jawa Timur",
  description: "Event equipment and production services.",
};

const evidence = "DEMO-EVIDENCE-REVISED-001";

const newActor = {
  id: "USR-VND-049",
  name: "Demo Vendor",
  email: "vendor049@example.com",
  role: "VENDOR",
  accountStatus: "ACTIVE",
};

const actorFor = vendor => ({
  ...vendor.owner,
  role: "VENDOR",
  accountStatus: vendor.accountStatus,
});

function setup(index = 0) {
  const repository =
    createMockVendorRepository({
      initialVendors: vendors,
    });

  const actor =
    index === -1
      ? newActor
      : actorFor(vendors[index]);

  const vendor =
    createVendorProfileDataSource({
      mode: "MOCK",
      actor,
      repository,
      latencyMs: 0,
    });

  const admin =
    createVendorVerificationDataSource({
      mode: "MOCK",
      actor: {
        id: "DEMO-ADMIN-001",
        role: "ADMIN",
      },
      repository,
      latencyMs: 0,
    });

  return {
    repository,
    vendor,
    admin,
    actor,
  };
}

async function update(vendor, data = profile) {
  const current = await vendor.getProfile();

  return vendor.updateProfile({
    profile: data,
    expectedVendor: current.vendor,
  });
}

const tests = [
  ["Explicit MOCK mode", async () => {
    assert.equal(setup().vendor.mode, "MOCK");
  }],

  ["API mode unavailable", async () => {
    assert.throws(
      () => createVendorProfileDataSource({
        mode: "API",
      })
    );
  }],

  ["Unspecified mode rejected", async () => {
    assert.throws(
      () => createVendorProfileDataSource()
    );
  }],

  ["Shared repository required", async () => {
    assert.throws(
      () => createVendorProfileDataSource({
        mode: "MOCK",
        actor: newActor,
      }),
      { code: "INVALID_REPOSITORY" }
    );
  }],

  ["Admin actor rejected", async () => {
    assert.throws(
      () => createVendorProfileDataSource({
        mode: "MOCK",
        actor: {
          ...newActor,
          role: "ADMIN",
        },
        repository: setup().repository,
      }),
      { code: "FORBIDDEN" }
    );
  }],

  ["Suspended account rejected", async () => {
    assert.throws(
      () => setup(5),
      { code: "ACCOUNT_NOT_ACTIVE" }
    );
  }],

  ["Invalid latency rejected", async () => {
    assert.throws(
      () => createVendorProfileDataSource({
        mode: "MOCK",
        actor: newActor,
        repository: setup().repository,
        latencyMs: -1,
      }),
      { code: "INVALID_LATENCY" }
    );
  }],

  ["Own profile returned", async () => {
    const result =
      await setup().vendor.getProfile();

    assert.equal(result.vendor.id, "VND-001");
    assert.equal(result.hasProfile, true);
  }],

  ["No cross-vendor listing API", async () => {
    const { vendor } = setup();

    assert.equal(vendor.listVendors, undefined);
    assert.equal(vendor.getVendorDetail, undefined);
  }],

  ["Unknown profile handled correctly", async () => {
    const result =
      await setup(-1).vendor.getProfile();

    assert.equal(result.vendor, null);
    assert.equal(result.hasProfile, false);
    assert.equal(result.permissions.canCreate, true);
  }],

  ["Returned profile is isolated", async () => {
    const { vendor } = setup();

    const first = await vendor.getProfile();

    first.vendor.storeName = "Changed";

    const second = await vendor.getProfile();

    assert.notEqual(
      second.vendor.storeName,
      "Changed"
    );
  }],

  ["Pending vendor is not business eligible", async () => {
    const result =
      await setup().vendor.getProfile();

    assert.equal(
      result.permissions.businessEligible,
      false
    );
  }],

  ["Verified vendor is business eligible", async () => {
    const result =
      await setup(1).vendor.getProfile();

    assert.equal(
      result.permissions.businessEligible,
      true
    );
  }],

  ["Create profile becomes pending", async () => {
    const { vendor } = setup(-1);

    const result = await vendor.createProfile({
      profile,
      evidenceReference: evidence,
    });

    assert.equal(result.vendor.id, "VND-049");
    assert.equal(
      result.vendor.verificationStatus,
      "PENDING"
    );
  }],

  ["Admin sees newly created vendor", async () => {
    const { vendor, admin } = setup(-1);

    await vendor.createProfile({
      profile,
      evidenceReference: evidence,
    });

    const summary =
      await admin.getVerificationSummary();

    assert.equal(summary.total, 49);
    assert.equal(summary.PENDING, 9);
  }],

  ["Duplicate profile creation rejected", async () => {
    const { vendor } = setup();

    await assert.rejects(
      vendor.createProfile({
        profile,
        evidenceReference: evidence,
      }),
      { code: "PROFILE_ALREADY_EXISTS" }
    );
  }],

  ["Profile update is successful", async () => {
    const { vendor } = setup();

    const result = await update(vendor);

    assert.equal(
      result.vendor.storeName,
      profile.storeName
    );
  }],

  ["Admin sees updated store information", async () => {
    const { vendor, admin } = setup();

    await update(vendor);

    const detail =
      await admin.getVendorDetail("VND-001");

    assert.equal(
      detail.storeName,
      profile.storeName
    );
  }],

  ["Material profile edit resets VERIFIED to PENDING", async () => {
    const { vendor } = setup(1);

    const before = await vendor.getProfile();

    const result = await update(vendor, {
      ...profile,
      storeName: before.vendor.storeName + " Revised",
    });

    assert.equal(
      result.vendor.verificationStatus,
      "PENDING"
    );

    assert.equal(
      result.permissions.businessEligible,
      false
    );
  }],

  ["Protected profile fields rejected", async () => {
    const { vendor } = setup();

    await assert.rejects(
      update(vendor, {
        ...profile,
        verificationStatus: "VERIFIED",
      }),
      { code: "PROTECTED_FIELD" }
    );
  }],

  ["Snapshot required for update", async () => {
    const { vendor } = setup();

    await assert.rejects(
      vendor.updateProfile({ profile }),
      { code: "EXPECTED_SNAPSHOT_REQUIRED" }
    );
  }],

  ["Suspended store edit allowed without self-reactivation", async () => {
    const { vendor } = setup(4);

    const result = await update(vendor);

    assert.equal(
      result.vendor.verificationStatus,
      "SUSPENDED"
    );

    assert.equal(
      result.permissions.canEdit,
      true
    );

    assert.equal(
      result.permissions.businessEligible,
      false
    );
  }],

  ["Admin approval visible to vendor", async () => {
    const { vendor, admin } = setup();

    await admin.approveVendor("VND-001", {
      expectedStatus: "PENDING",
      evidenceReviewed: true,
    });

    const result = await vendor.getProfile();

    assert.equal(
      result.vendor.verificationStatus,
      "VERIFIED"
    );

    assert.equal(
      result.permissions.businessEligible,
      true
    );
  }],

  ["Admin rejection feedback visible", async () => {
    const { vendor, admin } = setup();

    await admin.rejectVendor("VND-001", {
      expectedStatus: "PENDING",
      reason: "DEMO: Evidence requires correction.",
    });

    const result = await vendor.getProfile();

    assert.equal(
      result.vendor.verificationStatus,
      "REJECTED"
    );

    assert.match(
      result.vendor.reviewNote,
      /correction/
    );
  }],

  ["Rejected vendor resubmits successfully", async () => {
    const { vendor } = setup(3);

    const before = await vendor.getProfile();

    const result =
      await vendor.resubmitVerification({
        evidenceReference: evidence,
        expectedVendor: before.vendor,
      });

    assert.equal(
      result.vendor.verificationStatus,
      "PENDING"
    );

    assert.equal(
      result.vendor.evidence.reference,
      evidence
    );

    assert.equal(
      result.vendor.reviewNote,
      null
    );
  }],

  ["Admin sees resubmission", async () => {
    const { vendor, admin } = setup(3);

    const before = await vendor.getProfile();

    await vendor.resubmitVerification({
      evidenceReference: evidence,
      expectedVendor: before.vendor,
    });

    const summary =
      await admin.getVerificationSummary();

    assert.equal(summary.PENDING, 9);
    assert.equal(summary.REJECTED, 2);
  }],

  ["Pending vendor cannot resubmit", async () => {
    const { vendor } = setup();

    const before = await vendor.getProfile();

    await assert.rejects(
      vendor.resubmitVerification({
        evidenceReference: evidence,
        expectedVendor: before.vendor,
      }),
      { code: "INVALID_TRANSITION" }
    );
  }],

  ["Verified evidence change requires review", async () => {
    const { vendor } = setup(1);

    const before = await vendor.getProfile();

    const result = await vendor.updateEvidence({
      evidenceReference: evidence,
      expectedVendor: before.vendor,
    });

    assert.equal(
      result.vendor.verificationStatus,
      "PENDING"
    );

    assert.equal(
      result.permissions.businessEligible,
      false
    );
  }],

  ["Admin suspension removes eligibility", async () => {
    const { vendor, admin } = setup(1);

    await admin.suspendVendor("VND-002", {
      expectedStatus: "VERIFIED",
      reason: "DEMO: Further review.",
    });

    const result = await vendor.getProfile();

    assert.equal(
      result.vendor.verificationStatus,
      "SUSPENDED"
    );

    assert.equal(
      result.permissions.businessEligible,
      false
    );
  }],

  ["Admin reinstatement restores eligibility", async () => {
    const { vendor, admin } = setup(4);

    await admin.reinstateVendor("VND-005", {
      expectedStatus: "SUSPENDED",
      evidenceReviewed: true,
    });

    const result = await vendor.getProfile();

    assert.equal(
      result.permissions.businessEligible,
      true
    );
  }],

  ["Stale vendor snapshot rejected", async () => {
    const { vendor, admin } = setup();

    const before = await vendor.getProfile();

    await admin.approveVendor("VND-001", {
      expectedStatus: "PENDING",
      evidenceReviewed: true,
    });

    await assert.rejects(
      vendor.updateProfile({
        profile,
        expectedVendor: before.vendor,
      }),
      { code: "STATUS_CONFLICT" }
    );
  }],

  ["Vendor receives admin change notification", async () => {
    const { vendor, admin } = setup();

    let notifications = 0;

    const unsubscribe =
      vendor.subscribe(() => notifications++);

    await admin.approveVendor("VND-001", {
      expectedStatus: "PENDING",
      evidenceReviewed: true,
    });

    assert.equal(notifications, 1);

    unsubscribe();
  }],

  ["Vendor history excludes other stores", async () => {
    const { vendor, admin } = setup();

    await admin.rejectVendor("VND-003", {
      expectedStatus: "PENDING",
      reason: "DEMO: Correction required.",
    });

    assert.equal(
      (await vendor.getVerificationHistory())
        .length,
      0
    );
  }],

  ["Vendor history excludes internal actor ID", async () => {
    const { vendor, admin } = setup();

    await admin.approveVendor("VND-001", {
      expectedStatus: "PENDING",
      evidenceReviewed: true,
    });

    const history =
      await vendor.getVerificationHistory();

    assert.equal(history.length, 1);

    assert.equal(
      Object.hasOwn(history[0], "actorId"),
      false
    );
  }],

  ["Failed writes do not create audit records", async () => {
    const { vendor, repository } = setup();

    await assert.rejects(
      update(vendor, {
        ...profile,
        storeName: "",
      })
    );

    assert.equal(repository.getRevision(), 0);

    assert.equal(
      repository.getAuditHistory("VND-001")
        .length,
      0
    );
  }],

  ["Concurrent profile creation prevented", async () => {
    const { vendor, repository } = setup(-1);

    const results = await Promise.allSettled([
      vendor.createProfile({
        profile,
        evidenceReference: evidence,
      }),

      vendor.createProfile({
        profile,
        evidenceReference: evidence,
      }),
    ]);

    assert.equal(
      results.filter(
        r => r.status === "fulfilled"
      ).length,
      1
    );

    assert.equal(
      repository.listVendors().length,
      49
    );
  }],

  ["Original mock dataset remains unchanged", async () => {
    const { vendor } = setup();

    await update(vendor);

    assert.equal(vendors.length, 48);

    assert.notEqual(
      vendors[0].storeName,
      profile.storeName
    );
  }],
];

assert.equal(
  tests.length,
  37,
  "Unexpected migrated test count."
);

for (const [name, run] of tests) {
  test(name, async () => {
    await run();
  });
}
