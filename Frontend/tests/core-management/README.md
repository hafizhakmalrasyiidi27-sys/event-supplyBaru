# Core Management Automated Tests

## 1. Purpose

This directory contains reproducible automated regression tests for:

- A02 - Admin Vendor Verification
- V02 - Vendor Store Profile
- A03 - Admin User Management
- Shared MOCK dashboard integration
- Core Management corrections C01-C04

The test suite uses the built-in Node.js test runner and the
existing Frontend dependencies. No additional test framework
is required.

## 2. Prerequisites

- Node.js v24.22.0 (validated development version)
- npm
- Existing Frontend dependencies installed

Install dependencies from the Frontend directory using the
repository's existing package configuration.

If package-lock.json is available:

    cd Frontend
    npm ci

Do not modify dependency versions without team coordination.

## 3. Running the Complete Test Suite

From the repository root:

    node --test --test-reporter=tap "Frontend/tests/core-management/*.test.js" "Frontend/tests/core-management/legacy/*.test.js"

Alternatively, from the Frontend directory:

    node --test --test-reporter=tap "tests/core-management/*.test.js" "tests/core-management/legacy/*.test.js"

Both commands were verified successfully.

No running backend, Vite development server, database,
external review folder, or real authentication token is
required for these MOCK regression tests.

## 4. Running Individual Test Groups

From the repository root:

Correction tests:

    node --test --test-reporter=tap "Frontend/tests/core-management/*.test.js"

Migrated legacy tests:

    node --test --test-reporter=tap "Frontend/tests/core-management/legacy/*.test.js"

Ownership isolation tests:

    node --test --test-reporter=tap Frontend/tests/core-management/repositoryOwnershipIsolation.test.js

## 5. Test Inventory

### Permanent Correction Tests

| Module | Tests |
|---|---:|
| verificationAccountProtection.test.js | 14 |
| materialProfileChanges.test.js | 15 |
| suspendedStoreEditing.test.js | 16 |
| repositoryOwnershipIsolation.test.js | 30 |
| Total | 75 |

### Migrated Legacy Tests

| Module | Tests |
|---|---:|
| legacy/v02Repository.test.js | 24 |
| legacy/v02SharedAdapter.test.js | 24 |
| legacy/v02ProfileRules.test.js | 38 |
| legacy/v02ProfileAdapter.test.js | 37 |
| legacy/v02HookModule.test.js | 10 |
| legacy/v02IntegrationHardening.test.js | 12 |
| legacy/a03UserRepository.test.js | 24 |
| legacy/a03AccountRules.test.js | 36 |
| legacy/a03UserAdapter.test.js | 40 |
| legacy/a03HookModule.test.js | 10 |
| legacy/a03CrossFeatureIntegration.test.js | 18 |
| Total | 273 |

Combined inventory:

- Test modules: 15
- Legacy tests: 273
- Correction tests: 75
- Total test cases: 348

## 6. Correction Coverage

### C01 - Account Protection

Validates account eligibility during administrative vendor
approval and reinstatement.

Approval and reinstatement must not succeed when the
vendor owner account is inactive.

### C02 - Material Profile Changes

Validates verification status transitions when a verified
vendor modifies material store profile information.

Material store name or address changes return the store
to PENDING. Description-only changes and normalized
no-op updates preserve the existing verification status.

### C03 - Suspended Store Editing

Validates that an active vendor account can edit its
suspended store profile without bypassing suspension.

Profile editing does not grant self-reactivation or
restore business eligibility.

### C04 - Repository Ownership Isolation

Validates vendor-scoped repository access, internal vendor
ID generation, ownership checks, direct mutation guards,
concurrent profile creation, and session revocation.

Vendor-scoped access must not expose unrelated vendor
records or permit unauthorized verification transitions.

## 7. Legacy Migration

The legacy tests were migrated from the external
dashboard PR review package.

Migration changes were limited to:

- Repository-local test file placement
- Relative source import paths
- React package dependency resolution
- Node.js built-in test runner registration
- Expected test inventory assertions

Existing test scenarios, fixtures, and assertions were
retained.

The original external review files were preserved.

## 8. Verified Baseline

Verification date: 2026-12-16

Branch: feature/dashboard-core-management

Base committed checkpoint: 7d47032

Node.js: v24.22.0

| Verification | Result |
|---|---|
| Migrated legacy regression | 273/273 PASS |
| Complete repository regression | 348/348 PASS |
| Frontend directory regression | 348/348 PASS |
| Failed tests | 0 |
| Cancelled tests | 0 |
| Skipped tests | 0 |
| TODO tests | 0 |

The baseline was recorded from the correction working tree
before the final correction commit.

A successful run must return exit code 0.

Expected TAP summary:

    # tests 348
    # pass 348
    # fail 0
    # cancelled 0
    # skipped 0
    # todo 0

Execution duration may vary by machine.

## 9. Scope and Limitations

These tests validate the current MOCK implementation.

They do not establish:

- Actual backend authentication or authorization
- Real SQLite persistence or transaction integrity
- Production API endpoint availability
- Complete API Contract RC.2 conformance
- Production security or deployment readiness

The hook modules provide module-level smoke coverage,
not mounted React component lifecycle testing.

Manual browser UAT, responsive verification, production
builds, dependency checks, and API integration validation
are separate activities.

Real API alignment will be handled in a separate approved
development phase.

## 10. Maintenance and Ownership

- Preserve existing regression assertions.
- Add tests for new approved behavior and corrections.
- Keep test fixtures deterministic and isolated.
- Do not introduce real credentials or personal data.
- Do not commit local preview HTML or preview components.
- Do not modify shared authentication, routing, API client,
  package configuration, or backend files without
  coordination with their respective owners.
- Do not silently fall back from API mode to MOCK mode.

Run the complete regression suite before submitting
Core Management corrections for review.

Team review and approval remain required before merging.
