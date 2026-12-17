import test from "node:test";
import assert from "node:assert/strict";

import {
  ACCOUNT_ACTION,
  validateAdminActor,
  validateUserTarget,
  validateAccountReason,
  getUserManagementPermissions,
  getAvailableAccountActions,
  validateAccountAction,
} from "../../../src/features/admin/domain/userManagementRules.js";

import {
  userManagementMock,
} from "../../../src/features/admin/mocks/userManagementMock.js";

const users = userManagementMock.users;
const original = JSON.stringify(users);

const admin = users.find(
  u => u.id === "DEMO-ADMIN-001"
);

const otherAdmin = users.find(
  u => u.id === "DEMO-ADMIN-002"
);

const student = users.find(
  u => u.id === "USR-STD-001"
);

const vendor = users.find(
  u => u.id === "USR-VND-001"
);

const suspendedStudent = users.find(
  u => u.id === "USR-STD-003"
);

const suspendedVendor = users.find(
  u => u.id === "USR-VND-006"
);

function validate(overrides = {}) {
  return validateAccountAction({
    actor: admin,
    user: student,
    action: ACCOUNT_ACTION.SUSPEND,
    expectedVersion: 0,
    reason: "DEMO account review.",
    ...overrides,
  });
}

function expectCode(result, code) {
  assert.equal(result.ok, false);
  assert.equal(result.code, code);
}

const tests = [

  ["Active administrator accepted", () => {
    assert.equal(
      validateAdminActor(admin).ok,
      true
    );
  }],

  ["Student actor rejected", () => {
    expectCode(
      validateAdminActor(student),
      "FORBIDDEN"
    );
  }],

  ["Vendor actor rejected", () => {
    expectCode(
      validateAdminActor(vendor),
      "FORBIDDEN"
    );
  }],

  ["Suspended administrator rejected", () => {
    expectCode(
      validateAdminActor({
        ...admin,
        accountStatus: "SUSPENDED",
      }),
      "FORBIDDEN"
    );
  }],

  ["Missing administrator rejected", () => {
    expectCode(
      validateAdminActor(null),
      "FORBIDDEN"
    );
  }],

  ["Unknown target rejected", () => {
    expectCode(
      validate({ user: null }),
      "USER_NOT_FOUND"
    );
  }],

  ["Administrator self-suspension blocked", () => {
    expectCode(
      validate({ user: admin }),
      "PROTECTED_ACCOUNT"
    );
  }],

  ["Other administrator protected", () => {
    expectCode(
      validate({ user: otherAdmin }),
      "PROTECTED_ACCOUNT"
    );
  }],

  ["Unknown target role rejected", () => {
    expectCode(
      validate({
        user: {
          ...student,
          role: "UNKNOWN",
        },
      }),
      "INVALID_ROLE"
    );
  }],

  ["Unknown account status rejected", () => {
    expectCode(
      validate({
        user: {
          ...student,
          accountStatus: "UNKNOWN",
        },
      }),
      "INVALID_STATUS"
    );
  }],

  ["Active student suspension allowed", () => {
    const result = validate();

    assert.equal(result.ok, true);

    assert.equal(
      result.data.nextStatus,
      "SUSPENDED"
    );
  }],

  ["Active vendor suspension allowed", () => {
    assert.equal(
      validate({ user: vendor }).ok,
      true
    );
  }],

  ["Suspended student reactivation allowed", () => {
    const result = validate({
      user: suspendedStudent,
      action: ACCOUNT_ACTION.REACTIVATE,
      reason: "",
    });

    assert.equal(result.ok, true);

    assert.equal(
      result.data.nextStatus,
      "ACTIVE"
    );
  }],

  ["Suspended vendor reactivation allowed", () => {
    assert.equal(
      validate({
        user: suspendedVendor,
        action: ACCOUNT_ACTION.REACTIVATE,
      }).ok,
      true
    );
  }],

  ["Duplicate suspension rejected", () => {
    expectCode(
      validate({
        user: suspendedStudent,
      }),
      "INVALID_TRANSITION"
    );
  }],

  ["Active account reactivation rejected", () => {
    expectCode(
      validate({
        action: ACCOUNT_ACTION.REACTIVATE,
      }),
      "INVALID_TRANSITION"
    );
  }],

  ["Unknown action rejected", () => {
    expectCode(
      validate({
        action: "DELETE_ACCOUNT",
      }),
      "INVALID_ACTION"
    );
  }],

  ["Role promotion action rejected", () => {
    expectCode(
      validate({
        action: "PROMOTE_ADMIN",
      }),
      "INVALID_ACTION"
    );
  }],

  ["Expected version is required", () => {
    expectCode(
      validate({
        expectedVersion: undefined,
      }),
      "EXPECTED_VERSION_REQUIRED"
    );
  }],

  ["Stale account version rejected", () => {
    expectCode(
      validate({
        expectedVersion: 9,
      }),
      "STATUS_CONFLICT"
    );
  }],

  ["Negative expected version rejected", () => {
    expectCode(
      validate({
        expectedVersion: -1,
      }),
      "EXPECTED_VERSION_REQUIRED"
    );
  }],

  ["Noninteger expected version rejected", () => {
    expectCode(
      validate({
        expectedVersion: 0.5,
      }),
      "EXPECTED_VERSION_REQUIRED"
    );
  }],

  ["Invalid stored version rejected", () => {
    expectCode(
      validate({
        user: {
          ...student,
          version: null,
        },
      }),
      "INVALID_VERSION"
    );
  }],

  ["Version overflow rejected", () => {
    expectCode(
      validate({
        user: {
          ...student,
          version: Number.MAX_SAFE_INTEGER,
        },
        expectedVersion: Number.MAX_SAFE_INTEGER,
      }),
      "INVALID_VERSION"
    );
  }],

  ["Suspension reason is required", () => {
    expectCode(
      validate({
        reason: "",
      }),
      "REASON_REQUIRED"
    );
  }],

  ["Whitespace-only reason rejected", () => {
    expectCode(
      validate({
        reason: "   ",
      }),
      "REASON_REQUIRED"
    );
  }],

  ["Oversized reason rejected", () => {
    expectCode(
      validate({
        reason: "A".repeat(501),
      }),
      "INVALID_REASON"
    );
  }],

  ["Reason maximum boundary accepted", () => {
    assert.equal(
      validate({
        reason: "A".repeat(500),
      }).ok,
      true
    );
  }],

  ["NUL character rejected", () => {
    expectCode(
      validateAccountReason("DEMO\u0000TEST"),
      "INVALID_REASON"
    );
  }],

  ["Reason normalized before submission", () => {
    const result = validate({
      reason: "  DEMO review  ",
    });

    assert.equal(
      result.data.reason,
      "DEMO review"
    );
  }],

  ["Admin can view protected account detail", () => {
    const permissions =
      getUserManagementPermissions({
        actor: admin,
        user: otherAdmin,
      });

    assert.equal(
      permissions.canViewDetail,
      true
    );

    assert.equal(
      permissions.canManageAccount,
      false
    );
  }],

  ["Non-admin cannot view user directory", () => {
    const permissions =
      getUserManagementPermissions({
        actor: vendor,
        user: student,
      });

    assert.equal(
      permissions.canViewDirectory,
      false
    );

    assert.equal(
      permissions.canViewDetail,
      false
    );
  }],

  ["Active account exposes suspend action", () => {
    assert.deepEqual(
      getAvailableAccountActions({
        actor: admin,
        user: student,
      }),
      [ACCOUNT_ACTION.SUSPEND]
    );
  }],

  ["Suspended account exposes reactivate action", () => {
    assert.deepEqual(
      getAvailableAccountActions({
        actor: admin,
        user: suspendedVendor,
      }),
      [ACCOUNT_ACTION.REACTIVATE]
    );
  }],

  ["Protected account exposes no privileged actions", () => {
    const permissions =
      getUserManagementPermissions({
        actor: admin,
        user: otherAdmin,
      });

    assert.equal(
      permissions.canChangeRole,
      false
    );

    assert.equal(
      permissions.canViewCredentials,
      false
    );

    assert.equal(
      permissions.canResetPassword,
      false
    );

    assert.deepEqual(
      getAvailableAccountActions({
        actor: admin,
        user: otherAdmin,
      }),
      []
    );
  }],

  ["Business rules never mutate source data", () => {
    validate();

    validateUserTarget({
      actor: admin,
      user: vendor,
    });

    assert.equal(
      JSON.stringify(users),
      original
    );
  }],

];

assert.equal(
  tests.length,
  36,
  "Unexpected migrated test count."
);

for (const [name, run] of tests) {
  test(name, async () => {
    await run();
  });
}
