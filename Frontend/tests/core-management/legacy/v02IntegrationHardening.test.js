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

function setup() {
  const repository =
    createMockVendorRepository({
      initialVendors:
        vendorVerificationMock.vendors,
    });

  const fixture =
    vendorVerificationMock.vendors[0];

  const admin =
    createVendorVerificationDataSource({
      mode: "MOCK",
      actor: {
        id: "DEMO-ADMIN-001",
        name: "Admin Demo",
        role: "ADMIN",
      },
      repository,
      latencyMs: 0,
    });

  const vendor =
    createVendorProfileDataSource({
      mode: "MOCK",
      actor: {
        ...fixture.owner,
        role: "VENDOR",
        accountStatus: fixture.accountStatus,
      },
      repository,
      latencyMs: 0,
    });

  return {
    repository,
    admin,
    vendor,
    id: fixture.id,
  };
}

function options(snapshot) {
  return {
    expectedStatus:
      snapshot.verificationStatus,
    expectedVendor: snapshot,
    evidenceReviewed: true,
  };
}

async function updateProfile(vendor) {
  const own = await vendor.getProfile();

  return vendor.updateProfile({
    expectedVendor: own.vendor,
    profile: {
      storeName: "DEMO Revised Store",
      address: "Sukolilo, Surabaya, Jawa Timur",
      description:
        "Updated event procurement services.",
    },
  });
}

const tests = [

  ["Fresh snapshot accepted", async () => {
    const { admin, id } = setup();

    const snapshot =
      await admin.getVendorDetail(id);

    const result =
      await admin.approveVendor(
        id, options(snapshot)
      );

    assert.equal(
      result.vendor.verificationStatus,
      "VERIFIED"
    );
  }],

  ["Same-status profile conflict detected", async () => {
    const { admin, vendor, id } = setup();

    const snapshot =
      await admin.getVendorDetail(id);

    await updateProfile(vendor);

    await assert.rejects(
      admin.approveVendor(
        id, options(snapshot)
      ),
      { code: "STATUS_CONFLICT" }
    );
  }],

  ["Stale evidence blocked after resubmission", async () => {
    const { admin, vendor, id } = setup();

    const snapshot =
      await admin.getVendorDetail(id);

    await admin.rejectVendor(id, {
      ...options(snapshot),
      reason: "DEMO: Evidence requires correction.",
    });

    const own = await vendor.getProfile();

    await vendor.resubmitVerification({
      expectedVendor: own.vendor,
      evidenceReference:
        "DEMO-EVIDENCE-NEW-001",
    });

    const current =
      await admin.getVendorDetail(id);

    assert.equal(
      current.verificationStatus,
      "PENDING"
    );

    await assert.rejects(
      admin.approveVendor(
        id, options(snapshot)
      ),
      { code: "STATUS_CONFLICT" }
    );
  }],

  ["Fresh review succeeds after conflict", async () => {
    const { admin, vendor, id } = setup();

    const old =
      await admin.getVendorDetail(id);

    await updateProfile(vendor);

    await assert.rejects(
      admin.approveVendor(
        id, options(old)
      ),
      { code: "STATUS_CONFLICT" }
    );

    const fresh =
      await admin.getVendorDetail(id);

    const result =
      await admin.approveVendor(
        id, options(fresh)
      );

    assert.equal(
      result.vendor.verificationStatus,
      "VERIFIED"
    );
  }],

  ["Failed approval does not mutate audit or revision", async () => {
    const {
      repository, admin, vendor, id,
    } = setup();

    const snapshot =
      await admin.getVendorDetail(id);

    await updateProfile(vendor);

    const count =
      repository.getAuditHistory(id).length;

    const revision =
      repository.getRevision();

    await assert.rejects(
      admin.approveVendor(
        id, options(snapshot)
      ),
      { code: "STATUS_CONFLICT" }
    );

    assert.equal(
      repository.getAuditHistory(id).length,
      count
    );

    assert.equal(
      repository.getRevision(),
      revision
    );
  }],

  ["Duplicate approval prevented", async () => {
    const { admin, id } = setup();

    const snapshot =
      await admin.getVendorDetail(id);

    const results =
      await Promise.allSettled([
        admin.approveVendor(
          id, options(snapshot)
        ),
        admin.approveVendor(
          id, options(snapshot)
        ),
      ]);

    assert.equal(
      results.filter(
        item => item.status === "fulfilled"
      ).length,
      1
    );
  }],

  ["Admin subscriber receives vendor change", async () => {
    const { admin, vendor } = setup();

    let notifications = 0;

    const unsubscribe =
      admin.subscribe(() => notifications++);

    await updateProfile(vendor);

    assert.equal(notifications, 1);

    unsubscribe();
  }],

  ["Unsubscribe prevents further notification", async () => {
    const { admin, vendor } = setup();

    let notifications = 0;

    const unsubscribe =
      admin.subscribe(() => notifications++);

    unsubscribe();

    await updateProfile(vendor);

    assert.equal(notifications, 0);
  }],

  ["Invalid reviewed snapshot rejected", async () => {
    const { admin, id } = setup();

    await assert.rejects(
      admin.approveVendor(id, {
        expectedStatus: "PENDING",
        expectedVendor: null,
        evidenceReviewed: true,
      }),
      { code: "STATUS_CONFLICT" }
    );
  }],

  ["Evidence review remains required", async () => {
    const { admin, id } = setup();

    const snapshot =
      await admin.getVendorDetail(id);

    await assert.rejects(
      admin.approveVendor(id, {
        ...options(snapshot),
        evidenceReviewed: false,
      })
    );
  }],

  ["Unrelated vendor update permits approval", async () => {
    const { admin, id } = setup();

    const snapshot =
      await admin.getVendorDetail(id);

    const other =
      await admin.getVendorDetail("VND-003");

    await admin.rejectVendor("VND-003", {
      ...options(other),
      reason: "DEMO: Correction required.",
    });

    const result =
      await admin.approveVendor(
        id, options(snapshot)
      );

    assert.equal(
      result.vendor.verificationStatus,
      "VERIFIED"
    );
  }],

  ["Legacy adapter compatibility preserved", async () => {
    const { admin, id } = setup();

    const result =
      await admin.approveVendor(id, {
        expectedStatus: "PENDING",
        evidenceReviewed: true,
      });

    assert.equal(
      result.vendor.verificationStatus,
      "VERIFIED"
    );
  }],

];

assert.equal(
  tests.length,
  12,
  "Unexpected migrated test count."
);

for (const [name, run] of tests) {
  test(name, async () => {
    await run();
  });
}
