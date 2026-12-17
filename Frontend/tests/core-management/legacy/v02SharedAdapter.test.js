import test from "node:test";
import assert from "node:assert/strict";

import {
  createMockVendorRepository,
} from "../../../src/features/dashboard-shared/data/mockVendorRepository.js";

import {
  vendorVerificationMock,
} from "../../../src/features/admin/mocks/vendorVerificationMock.js";

import {
  createVendorVerificationDataSource,
} from "../../../src/features/admin/data/vendorVerificationDataSource.js";

const actor = {
  id: "DEMO-ADMIN-001",
  role: "ADMIN",
};

const makeRepository = () =>
  createMockVendorRepository({
    initialVendors: vendorVerificationMock.vendors,
  });

const makeAdapter = (repository) =>
  createVendorVerificationDataSource({
    mode: "MOCK",
    actor,
    repository,
    latencyMs: 0,
  });

async function approve(source) {
  return source.approveVendor("VND-001", {
    expectedStatus: "PENDING",
    evidenceReviewed: true,
  });
}

const tests = [
  ["Default adapter remains available", async () => {
    const source = makeAdapter();
    const summary = await source.getVerificationSummary();

    assert.equal(summary.total, 48);
    assert.equal(summary.PENDING, 8);
    assert.equal(summary.VERIFIED, 35);
    assert.equal(summary.REJECTED, 3);
    assert.equal(summary.SUSPENDED, 2);
  }],

  ["Shared repository injection works", async () => {
    const repo = makeRepository();
    const source = makeAdapter(repo);

    assert.equal(
      (await source.getVerificationSummary()).total,
      48
    );
  }],

  ["Invalid repository rejected", async () => {
    assert.throws(
      () => makeAdapter({}),
      { code: "INVALID_REPOSITORY" }
    );
  }],

  ["Non-admin actor rejected", async () => {
    assert.throws(
      () => createVendorVerificationDataSource({
        mode: "MOCK",
        actor: {
          id: "USR-VND-001",
          role: "VENDOR",
        },
      }),
      { code: "FORBIDDEN" }
    );
  }],

  ["Search remains functional", async () => {
    const source = makeAdapter();

    const result = await source.listVendors({
      search: "Arqam",
    });

    assert.equal(result.items.length, 1);
    assert.equal(result.items[0].id, "VND-001");
  }],

  ["Pagination remains functional", async () => {
    const result = await makeAdapter().listVendors({
      page: 2,
      pageSize: 10,
    });

    assert.equal(result.items.length, 10);
    assert.equal(result.items[0].id, "VND-011");
  }],

  ["Verification filter remains functional", async () => {
    const result = await makeAdapter().listVendors({
      verificationStatus: "PENDING",
    });

    assert.equal(result.pagination.totalItems, 8);
  }],

  ["Account filter remains functional", async () => {
    const result = await makeAdapter().listVendors({
      accountStatus: "SUSPENDED",
    });

    assert.equal(result.pagination.totalItems, 2);
  }],

  ["List projection excludes private evidence", async () => {
    const result = await makeAdapter().listVendors();

    assert.equal(
      Object.hasOwn(result.items[0], "evidence"),
      false
    );
  }],

  ["Approve writes into shared repository", async () => {
    const repo = makeRepository();
    const source = makeAdapter(repo);

    await approve(source);

    assert.equal(
      repo.getVendor("VND-001").verificationStatus,
      "VERIFIED"
    );
  }],

  ["Second adapter reads updated status", async () => {
    const repo = makeRepository();

    const first = makeAdapter(repo);
    const second = makeAdapter(repo);

    await approve(first);

    const vendor = await second.getVendorDetail(
      "VND-001"
    );

    assert.equal(
      vendor.verificationStatus,
      "VERIFIED"
    );
  }],

  ["Shared summary reflects approval", async () => {
    const repo = makeRepository();

    const first = makeAdapter(repo);
    const second = makeAdapter(repo);

    await approve(first);

    const summary =
      await second.getVerificationSummary();

    assert.equal(summary.total, 48);
    assert.equal(summary.PENDING, 7);
    assert.equal(summary.VERIFIED, 36);
  }],

  ["Shared audit history is readable", async () => {
    const repo = makeRepository();

    const first = makeAdapter(repo);
    const second = makeAdapter(repo);

    await approve(first);

    const history =
      await second.getAuditHistory("VND-001");

    assert.equal(history.length, 1);
    assert.equal(history[0].action, "APPROVE");
    assert.equal(history[0].actorId, actor.id);
  }],

  ["Adapter exposes change notification", async () => {
    const source = makeAdapter(makeRepository());

    let notifications = 0;

    const unsubscribe = source.subscribe(
      () => notifications++
    );

    await approve(source);

    assert.equal(notifications, 1);
    assert.equal(source.getRevision(), 1);

    unsubscribe();
  }],

  ["Independent default adapters remain isolated", async () => {
    const first = makeAdapter();
    const second = makeAdapter();

    await approve(first);

    const detail =
      await second.getVendorDetail("VND-001");

    assert.equal(
      detail.verificationStatus,
      "PENDING"
    );
  }],

  ["Approve without reviewed evidence rejected", async () => {
    const source = makeAdapter();

    await assert.rejects(
      source.approveVendor("VND-001", {
        expectedStatus: "PENDING",
        evidenceReviewed: false,
      }),
      { code: "EVIDENCE_NOT_REVIEWED" }
    );
  }],

  ["Reject without reason rejected", async () => {
    const source = makeAdapter();

    await assert.rejects(
      source.rejectVendor("VND-001", {
        expectedStatus: "PENDING",
        reason: " ",
      }),
      { code: "REASON_REQUIRED" }
    );
  }],

  ["Reject updates shared repository", async () => {
    const repo = makeRepository();
    const source = makeAdapter(repo);

    await source.rejectVendor("VND-003", {
      expectedStatus: "PENDING",
      reason: "DEMO: Evidence requires correction.",
    });

    assert.equal(
      repo.getVendor("VND-003").verificationStatus,
      "REJECTED"
    );
  }],

  ["Suspend preserves account status", async () => {
    const repo = makeRepository();
    const source = makeAdapter(repo);

    await source.suspendVendor("VND-002", {
      expectedStatus: "VERIFIED",
      reason: "DEMO: Further review.",
    });

    const vendor = repo.getVendor("VND-002");

    assert.equal(
      vendor.verificationStatus,
      "SUSPENDED"
    );

    assert.equal(vendor.accountStatus, "ACTIVE");
  }],

  ["Reinstate remains functional", async () => {
    const repo = makeRepository();
    const source = makeAdapter(repo);

    await source.reinstateVendor("VND-005", {
      expectedStatus: "SUSPENDED",
      evidenceReviewed: true,
    });

    assert.equal(
      repo.getVendor("VND-005").verificationStatus,
      "VERIFIED"
    );
  }],

  ["Stale status rejected across adapters", async () => {
    const repo = makeRepository();

    const first = makeAdapter(repo);
    const second = makeAdapter(repo);

    await approve(first);

    await assert.rejects(
      approve(second),
      { code: "STATUS_CONFLICT" }
    );
  }],

  ["Concurrent duplicate approval prevented", async () => {
    const repo = makeRepository();

    const first = makeAdapter(repo);
    const second = makeAdapter(repo);

    const results = await Promise.allSettled([
      approve(first),
      approve(second),
    ]);

    assert.equal(
      results.filter(r => r.status === "fulfilled").length,
      1
    );

    assert.equal(
      results.filter(r => r.status === "rejected").length,
      1
    );

    assert.equal(
      repo.getAuditHistory("VND-001").length,
      1
    );
  }],

  ["Audit IDs remain unique across adapters", async () => {
    const repo = makeRepository();

    const first = makeAdapter(repo);
    const second = makeAdapter(repo);

    await approve(first);

    await second.rejectVendor("VND-003", {
      expectedStatus: "PENDING",
      reason: "DEMO: Correction required.",
    });

    const records = [
      ...repo.getAuditHistory("VND-001"),
      ...repo.getAuditHistory("VND-003"),
    ];

    assert.equal(records.length, 2);
    assert.equal(
      new Set(records.map(r => r.id)).size,
      2
    );
  }],

  ["Original seed remains unchanged", async () => {
    const source = makeAdapter();

    await approve(source);

    assert.equal(
      vendorVerificationMock.vendors[0]
        .verificationStatus,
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
