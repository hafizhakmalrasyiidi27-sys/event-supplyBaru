import test from "node:test";
import assert from "node:assert/strict";

import {
  userManagementMock,
} from "../../../src/features/admin/mocks/userManagementMock.js";

import {
  createMockUserRepository,
} from "../../../src/features/dashboard-shared/data/mockUserRepository.js";

import {
  createUserManagementDataSource,
} from "../../../src/features/admin/data/userManagementDataSource.js";

const seed = userManagementMock.users;

const original = JSON.stringify(seed);

const admin = seed.find(
  user => user.id === "DEMO-ADMIN-001"
);

const studentId = "USR-STD-001";

function setup() {
  const repository =
    createMockUserRepository({
      initialUsers: seed,
    });

  const source =
    createUserManagementDataSource({
      mode: "MOCK",
      actor: admin,
      repository,
      latencyMs: 0,
    });

  return {
    repository,
    source,
  };
}

function suspension(source, options = {}) {
  return source.suspendUser(
    studentId,
    {
      expectedVersion: 0,
      reason: "DEMO account review.",
      ...options,
    }
  );
}

const tests = [

  ["Explicit MOCK mode", async () => {
    assert.equal(
      setup().source.mode,
      "MOCK"
    );
  }],

  ["API mode fails explicitly", async () => {
    assert.throws(
      () => createUserManagementDataSource({
        mode: "API",
      }),
      { code: "API_NOT_AVAILABLE" }
    );
  }],

  ["Unspecified data mode rejected", async () => {
    assert.throws(
      () => createUserManagementDataSource(),
      { code: "INVALID_DATA_MODE" }
    );
  }],

  ["Missing repository rejected", async () => {
    assert.throws(
      () => createUserManagementDataSource({
        mode: "MOCK",
        actor: admin,
      }),
      { code: "INVALID_REPOSITORY" }
    );
  }],

  ["Vendor actor rejected", async () => {
    const { repository } = setup();

    assert.throws(
      () => createUserManagementDataSource({
        mode: "MOCK",
        actor: repository.getUser("USR-VND-001"),
        repository,
      }),
      { code: "FORBIDDEN" }
    );
  }],

  ["Student actor rejected", async () => {
    const { repository } = setup();

    assert.throws(
      () => createUserManagementDataSource({
        mode: "MOCK",
        actor: repository.getUser(studentId),
        repository,
      }),
      { code: "FORBIDDEN" }
    );
  }],

  ["Unknown administrator rejected", async () => {
    const { repository } = setup();

    assert.throws(
      () => createUserManagementDataSource({
        mode: "MOCK",
        actor: {
          ...admin,
          id: "UNKNOWN-ADMIN",
        },
        repository,
      }),
      { code: "FORBIDDEN" }
    );
  }],

  ["Invalid latency rejected", async () => {
    const { repository } = setup();

    assert.throws(
      () => createUserManagementDataSource({
        mode: "MOCK",
        actor: admin,
        repository,
        latencyMs: -1,
      }),
      { code: "INVALID_LATENCY" }
    );
  }],

  ["Summary matches 120 users", async () => {
    const summary =
      await setup().source.getUserSummary();

    assert.equal(summary.total, 120);
    assert.equal(summary.active, 113);
    assert.equal(summary.suspended, 7);
    assert.equal(summary.students, 69);
    assert.equal(summary.vendors, 49);
    assert.equal(summary.admins, 2);
  }],

  ["Default pagination returns ten users", async () => {
    const result =
      await setup().source.listUsers();

    assert.equal(result.items.length, 10);
    assert.equal(result.pagination.total, 120);
    assert.equal(result.pagination.totalPages, 12);
  }],

  ["Search by name is case insensitive", async () => {
    const result =
      await setup().source.listUsers({
        search: "ARQAM MAHENDRA",
      });

    assert.equal(result.pagination.total, 1);

    assert.equal(
      result.items[0].id,
      "USR-VND-001"
    );
  }],

  ["Search by email", async () => {
    const result =
      await setup().source.listUsers({
        search: "vendor002@example.com",
      });

    assert.equal(result.pagination.total, 1);

    assert.equal(
      result.items[0].id,
      "USR-VND-002"
    );
  }],

  ["Search by user ID", async () => {
    const result =
      await setup().source.listUsers({
        search: studentId,
      });

    assert.equal(result.pagination.total, 1);

    assert.equal(
      result.items[0].id,
      studentId
    );
  }],

  ["Search trims whitespace", async () => {
    const result =
      await setup().source.listUsers({
        search: "  USR-VND-001  ",
      });

    assert.equal(result.pagination.total, 1);
  }],

  ["Role filter returns 49 vendors", async () => {
    const result =
      await setup().source.listUsers({
        role: "VENDOR",
      });

    assert.equal(result.pagination.total, 49);

    assert.ok(
      result.items.every(
        user => user.role === "VENDOR"
      )
    );
  }],

  ["Account status filter returns seven suspended", async () => {
    const result =
      await setup().source.listUsers({
        accountStatus: "SUSPENDED",
      });

    assert.equal(result.pagination.total, 7);
  }],

  ["Combined filter returns two suspended vendors", async () => {
    const result =
      await setup().source.listUsers({
        role: "VENDOR",
        accountStatus: "SUSPENDED",
      });

    assert.equal(result.pagination.total, 2);
  }],

  ["Empty results handled correctly", async () => {
    const result =
      await setup().source.listUsers({
        search: "UNKNOWN_USER_999",
      });

    assert.equal(result.items.length, 0);
    assert.equal(result.pagination.total, 0);
    assert.equal(result.pagination.from, 0);
    assert.equal(result.pagination.to, 0);
  }],

  ["Second page does not repeat first page", async () => {
    const { source } = setup();

    const first = await source.listUsers({
      page: 1,
    });

    const second = await source.listUsers({
      page: 2,
    });

    const ids =
      new Set(first.items.map(user => user.id));

    assert.ok(
      second.items.every(
        user => !ids.has(user.id)
      )
    );
  }],

  ["Out of range page is clamped", async () => {
    const result =
      await setup().source.listUsers({
        page: 999,
      });

    assert.equal(result.pagination.page, 12);
  }],

  ["Page size selection works", async () => {
    const result =
      await setup().source.listUsers({
        pageSize: 20,
      });

    assert.equal(result.items.length, 20);
    assert.equal(result.pagination.totalPages, 6);
  }],

  ["Invalid filters rejected", async () => {
    const { source } = setup();

    await assert.rejects(
      source.listUsers({ role: "UNKNOWN" }),
      { code: "INVALID_FILTER" }
    );

    await assert.rejects(
      source.listUsers({
        accountStatus: "UNKNOWN",
      }),
      { code: "INVALID_FILTER" }
    );
  }],

  ["Invalid pagination rejected", async () => {
    const { source } = setup();

    await assert.rejects(
      source.listUsers({ page: 0 }),
      { code: "INVALID_PAGE" }
    );

    await assert.rejects(
      source.listUsers({ pageSize: 999 }),
      { code: "INVALID_PAGE_SIZE" }
    );
  }],

  ["Name sorting works", async () => {
    const { source } = setup();

    const result =
      await source.listUsers({
        sort: "NAME_ASC",
        pageSize: 50,
      });

    for (let i = 1; i < result.items.length; i++) {
      assert.ok(
        result.items[i - 1].name.localeCompare(
          result.items[i].name,
          "id-ID",
          { sensitivity: "base" }
        ) <= 0
      );
    }
  }],

  ["Newest sorting keeps unknown dates last", async () => {
    const result =
      await setup().source.listUsers({
        sort: "NEWEST",
        pageSize: 50,
      });

    assert.ok(
      result.items.every(
        user => user.createdAt !== null
      )
    );

    for (let i = 1; i < result.items.length; i++) {
      assert.ok(
        Date.parse(result.items[i - 1].createdAt) >=
        Date.parse(result.items[i].createdAt)
      );
    }
  }],

  ["User detail includes account permissions", async () => {
    const detail =
      await setup().source.getUserDetail(
        studentId
      );

    assert.equal(detail.user.id, studentId);
    assert.equal(detail.permissions.canSuspend, true);
    assert.equal(detail.permissions.canReactivate, false);

    assert.deepEqual(
      detail.availableActions,
      ["SUSPEND_ACCOUNT"]
    );
  }],

  ["Administrator detail is read only", async () => {
    const detail =
      await setup().source.getUserDetail(
        admin.id
      );

    assert.equal(detail.permissions.canViewDetail, true);
    assert.equal(detail.permissions.canManageAccount, false);

    assert.deepEqual(
      detail.availableActions,
      []
    );
  }],

  ["Unknown user detail rejected", async () => {
    await assert.rejects(
      setup().source.getUserDetail("UNKNOWN"),
      { code: "USER_NOT_FOUND" }
    );
  }],

  ["Sensitive fields excluded", async () => {
    const result =
      await setup().source.listUsers();

    for (const user of result.items) {
      for (
        const key of [
          "password",
          "passwordHash",
          "token",
          "accessToken",
        ]
      ) {
        assert.equal(
          Object.hasOwn(user, key),
          false
        );
      }
    }
  }],

  ["Returned detail cannot mutate repository", async () => {
    const { source, repository } = setup();

    const detail =
      await source.getUserDetail(studentId);

    detail.user.accountStatus = "SUSPENDED";

    assert.equal(
      repository.getUser(studentId).accountStatus,
      "ACTIVE"
    );
  }],

  ["Account suspension succeeds", async () => {
    const { source } = setup();

    const result =
      await suspension(source);

    assert.equal(
      result.user.accountStatus,
      "SUSPENDED"
    );

    assert.equal(result.user.version, 1);

    assert.equal(
      result.permissions.canReactivate,
      true
    );
  }],

  ["Summary updates after suspension", async () => {
    const { source } = setup();

    await suspension(source);

    const summary =
      await source.getUserSummary();

    assert.equal(summary.active, 112);
    assert.equal(summary.suspended, 8);
    assert.equal(summary.total, 120);
  }],

  ["Account reactivation succeeds", async () => {
    const { source } = setup();

    await suspension(source);

    const result =
      await source.reactivateUser(
        studentId,
        { expectedVersion: 1 }
      );

    assert.equal(
      result.user.accountStatus,
      "ACTIVE"
    );

    assert.equal(result.user.version, 2);
  }],

  ["Account history records actor and actions", async () => {
    const { source } = setup();

    await suspension(source);

    await source.reactivateUser(
      studentId,
      { expectedVersion: 1 }
    );

    const history =
      await source.getUserAuditHistory(
        studentId
      );

    assert.equal(history.length, 2);

    assert.deepEqual(
      history.map(event => event.action),
      [
        "SUSPEND_ACCOUNT",
        "REACTIVATE_ACCOUNT",
      ]
    );

    assert.ok(
      history.every(
        event => event.actorId === admin.id &&
          event.timestamp
      )
    );
  }],

  ["Admin account mutation blocked", async () => {
    await assert.rejects(
      setup().source.suspendUser(
        admin.id,
        {
          expectedVersion: 0,
          reason: "DEMO",
        }
      ),
      { code: "PROTECTED_ACCOUNT" }
    );
  }],

  ["Stale version mutation rejected", async () => {
    const { source } = setup();

    await suspension(source);

    await assert.rejects(
      source.reactivateUser(
        studentId,
        { expectedVersion: 0 }
      ),
      { code: "STATUS_CONFLICT" }
    );
  }],

  ["Concurrent duplicate suspension prevented", async () => {
    const { source, repository } = setup();

    const results =
      await Promise.allSettled([
        suspension(source),
        suspension(source),
      ]);

    assert.equal(
      results.filter(
        result => result.status === "fulfilled"
      ).length,
      1
    );

    assert.equal(repository.getRevision(), 1);
  }],

  ["Failed mutation leaves audit unchanged", async () => {
    const { source, repository } = setup();

    await assert.rejects(
      suspension(source, { reason: "" }),
      { code: "REASON_REQUIRED" }
    );

    assert.equal(repository.getRevision(), 0);

    assert.equal(
      repository.getAuditHistory(studentId).length,
      0
    );
  }],

  ["Subscription and unsubscribe work", async () => {
    const { source } = setup();

    let calls = 0;

    const unsubscribe =
      source.subscribe(() => calls++);

    await suspension(source);

    unsubscribe();

    await source.reactivateUser(
      studentId,
      { expectedVersion: 1 }
    );

    assert.equal(calls, 1);
    assert.equal(source.getRevision(), 2);
  }],

  ["Shared repository and original seed preserved", async () => {
    const { source, repository } = setup();

    const secondSource =
      createUserManagementDataSource({
        mode: "MOCK",
        actor: admin,
        repository,
        latencyMs: 0,
      });

    await suspension(source);

    const detail =
      await secondSource.getUserDetail(
        studentId
      );

    assert.equal(
      detail.user.accountStatus,
      "SUSPENDED"
    );

    assert.equal(
      JSON.stringify(seed),
      original
    );
  }],

];

assert.equal(
  tests.length,
  40,
  "Unexpected migrated test count."
);

for (const [name, run] of tests) {
  test(name, async () => {
    await run();
  });
}
