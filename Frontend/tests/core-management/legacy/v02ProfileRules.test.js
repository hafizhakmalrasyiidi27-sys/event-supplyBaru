import test from "node:test";
import assert from "node:assert/strict";

import {
  PROFILE_ACTION,
  validateVendorActor,
  validateProfileInput,
  validateEvidenceInput,
  getVendorProfilePermissions,
  validateVendorProfileAction,
} from "../../../src/features/vendor/domain/vendorProfileRules.js";

import {
  vendorVerificationMock,
} from "../../../src/features/admin/mocks/vendorVerificationMock.js";

const vendors = vendorVerificationMock.vendors;

const pending = vendors[0];
const verified = vendors[1];
const rejected = vendors[3];
const suspended = vendors[4];
const blocked = vendors[5];

const actorFor = vendor => ({
  ...vendor.owner,
  role: "VENDOR",
  accountStatus: vendor.accountStatus,
});

const newActor = {
  id: "USR-VND-049",
  name: "Demo Vendor",
  email: "vendor049@example.com",
  role: "VENDOR",
  accountStatus: "ACTIVE",
};

const profile = {
  storeName: "Demo Event Store",
  address: "Sukolilo, Surabaya, Jawa Timur",
  description: "Event equipment and production services.",
};

const evidence = "DEMO-EVIDENCE-REVISED-001";

const actionFor = (
  vendor,
  action,
  extra = {}
) => validateVendorProfileAction({
  actor: actorFor(vendor),
  vendor,
  action,
  ...extra,
});

const tests = [
  ["Valid vendor actor", () => {
    assert.equal(
      validateVendorActor({
        actor: actorFor(pending),
        vendor: pending,
      }).ok,
      true
    );
  }],

  ["Admin role rejected", () => {
    assert.equal(
      validateVendorActor({
        actor: { ...newActor, role: "ADMIN" },
      }).code,
      "FORBIDDEN"
    );
  }],

  ["Student role rejected", () => {
    assert.equal(
      validateVendorActor({
        actor: { ...newActor, role: "STUDENT" },
      }).code,
      "FORBIDDEN"
    );
  }],

  ["Cross-owner access denied", () => {
    assert.equal(
      validateVendorActor({
        actor: actorFor(pending),
        vendor: verified,
      }).code,
      "FORBIDDEN"
    );
  }],

  ["Suspended account denied", () => {
    assert.equal(
      validateVendorActor({
        actor: actorFor(blocked),
        vendor: blocked,
      }).code,
      "ACCOUNT_NOT_ACTIVE"
    );
  }],

  ["Valid profile accepted", () => {
    assert.equal(
      validateProfileInput(profile).ok,
      true
    );
  }],

  ["Profile text trimmed", () => {
    const result = validateProfileInput({
      ...profile,
      storeName: "  Demo Store  ",
    });

    assert.equal(
      result.data.storeName,
      "Demo Store"
    );
  }],

  ["Blank store name rejected", () => {
    assert.equal(
      validateProfileInput({
        ...profile,
        storeName: " ",
      }).ok,
      false
    );
  }],

  ["Short address rejected", () => {
    assert.equal(
      validateProfileInput({
        ...profile,
        address: "ABC",
      }).ok,
      false
    );
  }],

  ["Blank description rejected", () => {
    assert.equal(
      validateProfileInput({
        ...profile,
        description: "",
      }).ok,
      false
    );
  }],

  ["Oversized name rejected", () => {
    assert.equal(
      validateProfileInput({
        ...profile,
        storeName: "A".repeat(101),
      }).ok,
      false
    );
  }],

  ["NUL character rejected", () => {
    assert.equal(
      validateProfileInput({
        ...profile,
        storeName: "Demo\0Store",
      }).ok,
      false
    );
  }],

  ...[
    "verificationStatus",
    "accountStatus",
    "role",
    "ownerId",
  ].map(field => [
    `Protected field rejected: ${field}`,
    () => {
      assert.equal(
        validateProfileInput({
          ...profile,
          [field]: "VERIFIED",
        }).code,
        "PROTECTED_FIELD"
      );
    },
  ]),

  ["Valid DEMO evidence accepted", () => {
    assert.equal(
      validateEvidenceInput(evidence).ok,
      true
    );
  }],

  ["Blank evidence rejected", () => {
    assert.equal(
      validateEvidenceInput(" ").ok,
      false
    );
  }],

  ["Non-DEMO evidence rejected", () => {
    assert.equal(
      validateEvidenceInput(
        "REAL-DOCUMENT-001"
      ).ok,
      false
    );
  }],

  ["First profile submission becomes pending", () => {
    const result = validateVendorProfileAction({
      actor: newActor,
      action: PROFILE_ACTION.CREATE,
      profile,
      evidenceReference: evidence,
    });

    assert.equal(result.ok, true);
    assert.equal(result.nextStatus, "PENDING");
  }],

  ["Duplicate profile creation rejected", () => {
    assert.equal(
      actionFor(
        pending,
        PROFILE_ACTION.CREATE,
        { profile, evidenceReference: evidence }
      ).code,
      "PROFILE_ALREADY_EXISTS"
    );
  }],

  ["First submission requires evidence", () => {
    assert.equal(
      validateVendorProfileAction({
        actor: newActor,
        action: PROFILE_ACTION.CREATE,
        profile,
      }).ok,
      false
    );
  }],

  ...[
    pending,
    verified,
    rejected,
  ].map(vendor => [
    `Material edit from ${vendor.verificationStatus} follows corrected lifecycle`,
    () => {
      const result = actionFor(
        vendor,
        PROFILE_ACTION.UPDATE,
        {
          profile: {
            ...profile,
            storeName: vendor.storeName + " Revised",
          },
        }
      );

      assert.equal(result.ok, true);

      const expected =
        vendor.verificationStatus === "VERIFIED"
          ? "PENDING"
          : vendor.verificationStatus;

      assert.equal(
        result.nextStatus,
        expected
      );
    },
  ]),

  ["Active owner can edit suspended profile without reactivation", () => {
    const result = actionFor(
      suspended,
      PROFILE_ACTION.UPDATE,
      { profile }
    );

    assert.equal(result.ok, true);
    assert.equal(result.nextStatus, "SUSPENDED");
  }],

  ["Rejected vendor can resubmit", () => {
    const result = actionFor(
      rejected,
      PROFILE_ACTION.RESUBMIT,
      { evidenceReference: evidence }
    );

    assert.equal(result.ok, true);
    assert.equal(result.nextStatus, "PENDING");
  }],

  ["Pending vendor cannot resubmit", () => {
    assert.equal(
      actionFor(
        pending,
        PROFILE_ACTION.RESUBMIT,
        { evidenceReference: evidence }
      ).ok,
      false
    );
  }],

  ["Suspended vendor cannot resubmit", () => {
    assert.equal(
      actionFor(
        suspended,
        PROFILE_ACTION.RESUBMIT,
        { evidenceReference: evidence }
      ).ok,
      false
    );
  }],

  ["Unchanged evidence rejected", () => {
    assert.equal(
      actionFor(
        rejected,
        PROFILE_ACTION.RESUBMIT,
        {
          evidenceReference:
            rejected.evidence.reference,
        }
      ).code,
      "EVIDENCE_UNCHANGED"
    );
  }],

  ["Verified evidence update returns pending", () => {
    const result = actionFor(
      verified,
      PROFILE_ACTION.UPDATE_EVIDENCE,
      { evidenceReference: evidence }
    );

    assert.equal(result.ok, true);
    assert.equal(result.nextStatus, "PENDING");
  }],

  ["Verified active vendor is eligible", () => {
    assert.equal(
      getVendorProfilePermissions({
        actor: actorFor(verified),
        vendor: verified,
      }).businessEligible,
      true
    );
  }],

  ...[
    pending,
    rejected,
    suspended,
    blocked,
  ].map(vendor => [
    `Ineligible vendor blocked: ${vendor.id}`,
    () => {
      assert.equal(
        getVendorProfilePermissions({
          actor: actorFor(vendor),
          vendor,
        }).businessEligible,
        false
      );
    },
  ]),

  ["Unknown action rejected", () => {
    assert.equal(
      actionFor(pending, "APPROVE").code,
      "INVALID_ACTION"
    );
  }],

  ["Original dataset unchanged", () => {
    assert.equal(
      pending.verificationStatus,
      "PENDING"
    );

    assert.equal(
      rejected.verificationStatus,
      "REJECTED"
    );

    assert.equal(vendors.length, 48);
  }],
];

assert.equal(
  tests.length,
  38,
  "Unexpected migrated test count."
);

for (const [name, run] of tests) {
  test(name, async () => {
    await run();
  });
}
