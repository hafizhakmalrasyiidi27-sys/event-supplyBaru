import test from "node:test";
import assert from "node:assert/strict";

import {
  createMockVendorRepository,
} from "../../../src/features/dashboard-shared/data/mockVendorRepository.js";

import {
  vendorVerificationMock,
} from "../../../src/features/admin/mocks/vendorVerificationMock.js";

const makeRepository = () =>
  createMockVendorRepository({
    initialVendors: vendorVerificationMock.vendors,
  });

function approveFixture(repository) {
  const current = repository.getVendor("VND-001");

  return repository.commitVendorChange({
    vendorId: current.id,
    expectedVendor: current,

    nextVendor: {
      ...current,
      verificationStatus: "VERIFIED",
    },

    auditRecord: {
      vendorId: current.id,
      actorId: "DEMO-ADMIN-001",
      actorRole: "ADMIN",
      action: "APPROVE",
      previousStatus: current.verificationStatus,
      nextStatus: "VERIFIED",
      timestamp: new Date().toISOString(),
      result: "SUCCESS",
    },
  });
}

const tests = [
  ["Repository initializes 48 vendors", () => {
    const repo = makeRepository();
    assert.equal(repo.listVendors().length, 48);
  }],

  ["Explicit mock mode", () => {
    assert.equal(makeRepository().mode, "MOCK");
  }],

  ["Original owner names preserved", () => {
    const repo = makeRepository();

    assert.deepEqual(
      repo.listVendors()
        .slice(0, 5)
        .map(v => v.owner.name.split(" ")[0]),
      ["Arqam", "Dafa", "Caca", "Sophy", "Stipen"]
    );
  }],

  ["Find vendor by ID", () => {
    const repo = makeRepository();
    assert.equal(
      repo.getVendor("VND-001").id,
      "VND-001"
    );
  }],

  ["Find vendor by owner ID", () => {
    const repo = makeRepository();

    assert.equal(
      repo.getVendorByOwnerId(
        "USR-VND-001"
      ).id,
      "VND-001"
    );
  }],

  ["Unknown vendor returns null", () => {
    assert.equal(
      makeRepository().getVendor("UNKNOWN"),
      null
    );
  }],

  ["Unknown owner returns null", () => {
    assert.equal(
      makeRepository().getVendorByOwnerId("UNKNOWN"),
      null
    );
  }],

  ["Vendor data cannot be mutated externally", () => {
    const repo = makeRepository();

    const vendor = repo.getVendor("VND-001");
    vendor.storeName = "External mutation";

    assert.notEqual(
      repo.getVendor("VND-001").storeName,
      "External mutation"
    );
  }],

  ["Vendor list is isolated", () => {
    const repo = makeRepository();
    const vendors = repo.listVendors();

    vendors.pop();

    assert.equal(repo.listVendors().length, 48);
  }],

  ["Independent repositories remain isolated", () => {
    const first = makeRepository();
    const second = makeRepository();

    approveFixture(first);

    assert.equal(
      second.getVendor("VND-001").verificationStatus,
      "PENDING"
    );
  }],

  ["Initial revision is zero", () => {
    assert.equal(makeRepository().getRevision(), 0);
  }],

  ["Successful write updates vendor", () => {
    const repo = makeRepository();
    approveFixture(repo);

    assert.equal(
      repo.getVendor("VND-001").verificationStatus,
      "VERIFIED"
    );
  }],

  ["Successful write creates audit record", () => {
    const repo = makeRepository();
    approveFixture(repo);

    const records = repo.getAuditHistory("VND-001");

    assert.equal(records.length, 1);
    assert.equal(records[0].action, "APPROVE");
    assert.equal(records[0].id, "DEMO-AUDIT-1");
  }],

  ["Successful write increments revision", () => {
    const repo = makeRepository();
    approveFixture(repo);

    assert.equal(repo.getRevision(), 1);
  }],

  ["Subscribers receive change notification", () => {
    const repo = makeRepository();
    let notifications = 0;

    repo.subscribe(() => notifications++);

    approveFixture(repo);

    assert.equal(notifications, 1);
  }],

  ["Unsubscribe stops notifications", () => {
    const repo = makeRepository();
    let notifications = 0;

    const unsubscribe =
      repo.subscribe(() => notifications++);

    unsubscribe();
    approveFixture(repo);

    assert.equal(notifications, 0);
  }],

  ["Stale updates are rejected", () => {
    const repo = makeRepository();
    const stale = repo.getVendor("VND-001");

    approveFixture(repo);

    assert.throws(
      () => repo.commitVendorChange({
        vendorId: stale.id,
        expectedVendor: stale,
        nextVendor: stale,
      }),
      { code: "STATUS_CONFLICT" }
    );

    assert.equal(repo.getRevision(), 1);
  }],

  ["Vendor identity cannot be changed", () => {
    const repo = makeRepository();
    const current = repo.getVendor("VND-001");

    assert.throws(
      () => repo.commitVendorChange({
        vendorId: current.id,
        expectedVendor: current,
        nextVendor: {
          ...current,
          id: "CHANGED-ID",
        },
      }),
      { code: "IMMUTABLE_IDENTITY" }
    );
  }],

  ["Invalid audit record prevents mutation", () => {
    const repo = makeRepository();
    const current = repo.getVendor("VND-001");

    assert.throws(
      () => repo.commitVendorChange({
        vendorId: current.id,
        expectedVendor: current,
        nextVendor: {
          ...current,
          verificationStatus: "VERIFIED",
        },
      }),
      { code: "INVALID_AUDIT_RECORD" }
    );

    assert.equal(
      repo.getVendor("VND-001").verificationStatus,
      "PENDING"
    );

    assert.equal(repo.getRevision(), 0);
  }],

  ["Audit history is isolated", () => {
    const repo = makeRepository();
    approveFixture(repo);

    const history = repo.getAuditHistory("VND-001");
    history[0].action = "CHANGED";

    assert.equal(
      repo.getAuditHistory("VND-001")[0].action,
      "APPROVE"
    );
  }],

  ["Duplicate vendor ID rejected", () => {
    const repo = makeRepository();

    assert.throws(
      () => repo.createVendor({
        vendor: repo.getVendor("VND-001"),
      }),
      { code: "DUPLICATE_VENDOR" }
    );
  }],

  ["Duplicate owner rejected", () => {
    const repo = makeRepository();

    const vendor = {
      ...repo.getVendor("VND-001"),
      id: "VND-049",
    };

    assert.throws(
      () => repo.createVendor({ vendor }),
      { code: "DUPLICATE_OWNER" }
    );
  }],

  ["New vendor creation supported", () => {
    const repo = makeRepository();

    const vendor = {
      ...repo.getVendor("VND-001"),
      id: "VND-049",
      storeName: "DEMO New Store",
      owner: {
        id: "USR-VND-049",
        name: "Demo Vendor",
        email: "vendor049@example.com",
      },
    };

    repo.createVendor({
      vendor,
      auditRecord: {
        vendorId: vendor.id,
        actorId: vendor.owner.id,
        actorRole: "VENDOR",
        action: "CREATE_PROFILE",
        timestamp: new Date().toISOString(),
      },
    });

    assert.equal(repo.listVendors().length, 49);

    assert.equal(
      repo.getVendorByOwnerId("USR-VND-049").id,
      "VND-049"
    );

    assert.equal(repo.getRevision(), 1);
  }],

  ["Original dataset remains unchanged", () => {
    const repo = makeRepository();
    approveFixture(repo);

    assert.equal(
      vendorVerificationMock.vendors[0].verificationStatus,
      "PENDING"
    );

    assert.equal(
      vendorVerificationMock.vendors.length,
      48
    );
  }],
];

assert.equal(
  tests.length,
  24,
  "Unexpected migrated test count."
);

for (const [name, run] of tests) {
  test(name, async () => {
    await run();
  });
}
