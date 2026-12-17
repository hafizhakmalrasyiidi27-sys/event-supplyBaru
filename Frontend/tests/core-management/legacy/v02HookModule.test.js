import test from "node:test";
import assert from "node:assert/strict";

import * as hookModule
  from "../../../src/features/vendor/hooks/useVendorProfile.js";

import * as React
  from "react";

import {
  PROFILE_ACTION,
} from "../../../src/features/vendor/domain/vendorProfileRules.js";

const tests = [
  ["Hook module imports successfully", () => {
    assert.ok(hookModule);
  }],

  ["useVendorProfile export exists", () => {
    assert.ok(
      Object.hasOwn(
        hookModule,
        "useVendorProfile"
      )
    );
  }],

  ["Custom hook is a function", () => {
    assert.equal(
      typeof hookModule.useVendorProfile,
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

  ["Create and update actions available", () => {
    assert.equal(
      PROFILE_ACTION.CREATE,
      "CREATE_PROFILE"
    );

    assert.equal(
      PROFILE_ACTION.UPDATE,
      "UPDATE_PROFILE"
    );
  }],

  ["Verification actions available", () => {
    assert.equal(
      PROFILE_ACTION.RESUBMIT,
      "RESUBMIT_VERIFICATION"
    );

    assert.equal(
      PROFILE_ACTION.UPDATE_EVIDENCE,
      "UPDATE_EVIDENCE"
    );
  }],

  ["Hook uses injected data source", () => {
    assert.equal(
      hookModule.useVendorProfile.length,
      1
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
