import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";

import {
  useUserManagement,
} from "../../../src/features/admin/hooks/useUserManagement.js";

import {
  userManagementMock,
} from "../../../src/features/admin/mocks/userManagementMock.js";

import {
  createMockUserRepository,
} from "../../../src/features/dashboard-shared/data/mockUserRepository.js";

import {
  createUserManagementDataSource,
} from "../../../src/features/admin/data/userManagementDataSource.js";



const repository =
  createMockUserRepository({
    initialUsers: userManagementMock.users,
  });

const source =
  createUserManagementDataSource({
    mode: "MOCK",
    actor: repository.getUser(
      "DEMO-ADMIN-001"
    ),
    repository,
    latencyMs: 0,
  });

const tests = [
  ["Hook module imports successfully", () => {
    assert.ok(useUserManagement);
  }],

  ["Named hook export is a function", () => {
    assert.equal(
      typeof useUserManagement,
      "function"
    );
  }],

  ["React useState available", () => {
    assert.equal(
      typeof React.useState,
      "function"
    );
  }],

  ["React useEffect available", () => {
    assert.equal(
      typeof React.useEffect,
      "function"
    );
  }],

  ["React useCallback available", () => {
    assert.equal(
      typeof React.useCallback,
      "function"
    );
  }],

  ["React useRef available", () => {
    assert.equal(
      typeof React.useRef,
      "function"
    );
  }],

  ["Summary and directory methods available", () => {
    assert.equal(
      typeof source.getUserSummary,
      "function"
    );

    assert.equal(
      typeof source.listUsers,
      "function"
    );
  }],

  ["Detail and history methods available", () => {
    assert.equal(
      typeof source.getUserDetail,
      "function"
    );

    assert.equal(
      typeof source.getUserAuditHistory,
      "function"
    );
  }],

  ["Account mutation methods available", () => {
    assert.equal(
      typeof source.suspendUser,
      "function"
    );

    assert.equal(
      typeof source.reactivateUser,
      "function"
    );
  }],

  ["Subscription and revision available", () => {
    assert.equal(
      typeof source.subscribe,
      "function"
    );

    assert.equal(
      typeof source.getRevision,
      "function"
    );
  }],
];

assert.equal(
  tests.length,
  10,
  "Unexpected migrated test count."
);

for (const [name, run] of tests) {
  test(name, async () => {
    await run();
  });
}
