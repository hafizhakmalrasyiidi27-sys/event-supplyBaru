import test from "node:test";
import assert from "node:assert/strict";

import {
  userManagementMock,
} from "../../../src/features/admin/mocks/userManagementMock.js";

import {
  vendorVerificationMock,
} from "../../../src/features/admin/mocks/vendorVerificationMock.js";

import {
  createMockUserRepository,
} from "../../../src/features/dashboard-shared/data/mockUserRepository.js";

const seed = userManagementMock.users;

const original = JSON.stringify(seed);

const setup = () =>
  createMockUserRepository({
    initialUsers: seed,
  });

const adminId = "DEMO-ADMIN-001";
const studentId = "USR-STD-001";

const suspend = (repo, overrides = {}) =>
  repo.commitAccountStatus({
    userId: studentId,
    actorId: adminId,
    expectedVersion: 0,
    nextStatus: "SUSPENDED",
    reason: "DEMO account review.",
    ...overrides,
  });

const tests = [

  ["Dataset contains 120 users", () => {
    assert.equal(seed.length, 120);
  }],

  ["Role distribution is correct", () => {
    assert.equal(
      seed.filter(u => u.role === "ADMIN").length,
      2
    );

    assert.equal(
      seed.filter(u => u.role === "VENDOR").length,
      49
    );

    assert.equal(
      seed.filter(u => u.role === "STUDENT").length,
      69
    );
  }],

  ["Account distribution is correct", () => {
    assert.equal(
      seed.filter(
        u => u.accountStatus === "ACTIVE"
      ).length,
      113
    );

    assert.equal(
      seed.filter(
        u => u.accountStatus === "SUSPENDED"
      ).length,
      7
    );
  }],

  ["Existing vendor identities preserved", () => {
    for (
      const vendor of vendorVerificationMock.vendors
    ) {
      const user = seed.find(
        u => u.id === vendor.owner.id
      );

      assert.ok(user);
      assert.equal(user.name, vendor.owner.name);
      assert.equal(user.email, vendor.owner.email);

      assert.equal(
        user.accountStatus,
        vendor.accountStatus
      );
    }
  }],

  ["New vendor account has no existing store", () => {
    assert.ok(
      seed.some(u => u.id === "USR-VND-049")
    );

    assert.equal(
      vendorVerificationMock.vendors.some(
        v => v.owner.id === "USR-VND-049"
      ),
      false
    );
  }],

  ["User IDs and emails are unique", () => {
    assert.equal(
      new Set(seed.map(u => u.id)).size,
      seed.length
    );

    assert.equal(
      new Set(
        seed.map(u => u.email.toLowerCase())
      ).size,
      seed.length
    );
  }],

  ["Explicit dataset required", () => {
    assert.throws(
      () => createMockUserRepository(),
      { code: "INVALID_DATASET" }
    );
  }],

  ["Repository initializes in MOCK mode", () => {
    const repo = setup();

    assert.equal(repo.mode, "MOCK");
    assert.equal(repo.listUsers().length, 120);
    assert.equal(repo.getRevision(), 0);
  }],

  ["Unknown user returns null", () => {
    assert.equal(
      setup().getUser("UNKNOWN"),
      null
    );
  }],

  ["Returned user data is isolated", () => {
    const repo = setup();

    const user = repo.getUser(studentId);
    user.accountStatus = "SUSPENDED";

    assert.equal(
      repo.getUser(studentId).accountStatus,
      "ACTIVE"
    );
  }],

  ["Sensitive input fields are excluded", () => {
    const repo = createMockUserRepository({
      initialUsers: [
        {
          ...seed[0],
          password: "DEMO_ONLY",
          passwordHash: "DEMO_ONLY",
          token: "DEMO_ONLY",
        },
      ],
    });

    const user = repo.getUser(seed[0].id);

    for (
      const key of [
        "password",
        "passwordHash",
        "token",
      ]
    ) {
      assert.equal(
        Object.hasOwn(user, key),
        false
      );
    }
  }],

  ["Duplicate user ID rejected", () => {
    assert.throws(
      () => createMockUserRepository({
        initialUsers: [seed[0], seed[0]],
      }),
      { code: "DUPLICATE_USER_ID" }
    );
  }],

  ["Duplicate email rejected", () => {
    assert.throws(
      () => createMockUserRepository({
        initialUsers: [
          seed[0],
          { ...seed[0], id: "OTHER" },
        ],
      }),
      { code: "DUPLICATE_EMAIL" }
    );
  }],

  ["Suspension updates status and version", () => {
    const repo = setup();
    const result = suspend(repo);

    assert.equal(
      result.user.accountStatus,
      "SUSPENDED"
    );

    assert.equal(result.user.version, 1);
    assert.equal(repo.getRevision(), 1);

    assert.equal(
      result.user.role,
      "STUDENT"
    );
  }],

  ["Suspension creates audit event", () => {
    const repo = setup();

    suspend(repo);

    const history =
      repo.getAuditHistory(studentId);

    assert.equal(history.length, 1);

    assert.equal(
      history[0].action,
      "SUSPEND_ACCOUNT"
    );

    assert.equal(history[0].actorId, adminId);
    assert.ok(history[0].timestamp);
  }],

  ["Reactivation preserves identity", () => {
    const repo = setup();

    suspend(repo);

    const result = suspend(repo, {
      expectedVersion: 1,
      nextStatus: "ACTIVE",
      reason: "",
    });

    assert.equal(
      result.user.accountStatus,
      "ACTIVE"
    );

    assert.equal(result.user.version, 2);
    assert.equal(result.user.id, studentId);

    assert.equal(
      repo.getAuditHistory(studentId).length,
      2
    );
  }],

  ["Stale version rejected after status cycle", () => {
    const repo = setup();

    suspend(repo);

    suspend(repo, {
      expectedVersion: 1,
      nextStatus: "ACTIVE",
    });

    assert.throws(
      () => suspend(repo),
      { code: "STATUS_CONFLICT" }
    );
  }],

  ["Non-admin cannot mutate account status", () => {
    const repo = setup();

    assert.throws(
      () => suspend(repo, {
        actorId: "USR-VND-001",
      }),
      { code: "FORBIDDEN" }
    );
  }],

  ["Admin accounts are protected", () => {
    const repo = setup();

    for (
      const userId of [
        adminId,
        "DEMO-ADMIN-002",
      ]
    ) {
      assert.throws(
        () => suspend(repo, { userId }),
        { code: "PROTECTED_ACCOUNT" }
      );
    }
  }],

  ["Missing suspension reason rejected", () => {
    const repo = setup();

    assert.throws(
      () => suspend(repo, { reason: "" }),
      { code: "REASON_REQUIRED" }
    );
  }],

  ["Failed writes do not mutate audit or revision", () => {
    const repo = setup();

    assert.throws(
      () => suspend(repo, {
        expectedVersion: 99,
      })
    );

    assert.equal(repo.getRevision(), 0);

    assert.equal(
      repo.getAuditHistory(studentId).length,
      0
    );

    assert.equal(
      repo.getUser(studentId).accountStatus,
      "ACTIVE"
    );
  }],

  ["Subscribers receive change notification", () => {
    const repo = setup();

    const events = [];

    const unsubscribe = repo.subscribe(
      event => events.push(event)
    );

    suspend(repo);
    unsubscribe();

    assert.equal(events.length, 1);
    assert.equal(events[0].userId, studentId);
    assert.equal(events[0].revision, 1);
  }],

  ["Unsubscribe prevents notifications", () => {
    const repo = setup();

    let calls = 0;

    const unsubscribe = repo.subscribe(
      () => calls++
    );

    unsubscribe();
    suspend(repo);

    assert.equal(calls, 0);
  }],

  ["Independent repositories and seed preserved", () => {
    const first = setup();
    const second = setup();

    suspend(first);

    assert.equal(
      second.getUser(studentId).accountStatus,
      "ACTIVE"
    );

    assert.equal(
      JSON.stringify(seed),
      original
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
