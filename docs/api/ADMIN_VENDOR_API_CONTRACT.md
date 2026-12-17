
# Event Supply — Admin & Vendor API Contract

> For Package 3 schema v3 rules, inventory, confirmation and activation, see the [final backend integration contract](FINAL_BACKEND_INTEGRATION_CONTRACT.md).

Version: 1.0.0-rc.2
Date: 16 December 2026
Project: Event Supply — Kelompok 5
Owner: Backend & Integration Lead

Status: Core Management API implementation candidate. Pending team review. Endpoints are not yet implemented.
Scope: Module 04A, Core Management API.
Endpoints described here are not yet implemented.

## 1. Objective

Define the protected API contracts for Admin Center
and Vendor Center without changing the existing
authentication architecture or public Marketplace API.

Functional baseline:

- Admin & Vendor BRD v1.0
- Authentication API Contract
- Marketplace API Contract v1.0
- Database Schema v1

The system remains one React + Vite frontend,
one Express backend, and one SQLite database.

## 2. API Configuration

Backend base URL:

    http://127.0.0.1:3000/api

Frontend development origin:

    http://localhost:5173

Protected requests require:

    Authorization: Bearer <session-token>

Requests containing JSON require:

    Content-Type: application/json

All protected responses use:

    Cache-Control: no-store

Authentication continues to use opaque session tokens.
No JWT decoding or alternative authentication system.

All identifiers are positive safe integers.
All monetary values are integer IDR.
All API timestamps use UTC.
Frontend displays timestamps in WIB.

Response fields use camelCase.

## 3. Roles and Authorization

| Resource | ADMIN | VENDOR | STUDENT |
|---|---|---|---|
| Own vendor profile | No | Yes | No |
| Other vendor private profile | Yes | No | No |
| Vendor verification mutation | Yes | No | No |
| User management | Yes | No | No |
| Own product management | No | Yes | No |
| Platform product moderation | Yes | No | No |
| Own vendor orders | No | Yes | No |
| Platform order monitoring | Yes | No | No |

Authentication must run before role authorization.

Frontend route guards are not security boundaries.

Vendor ownership must be derived from the
authenticated user ID, never from a client-provided
owner ID.

An ACTIVE vendor account is not necessarily
a VERIFIED store.

A SUSPENDED account cannot access protected APIs.

Authorization must be rechecked inside sensitive
write transactions to avoid stale permissions.

## 4. Standard Response Contract

### 4.1 Success

HTTP 200 or 201:

```json
{
  "success": true,
  "message": "Request completed successfully",
  "data": {}
}
```

### 4.2 Validation failure

HTTP 400:

```json
{
  "success": false,
  "message": "Validation failed",
  "code": "VALIDATION_ERROR",
  "errors": [
    {
      "field": "name",
      "message": "Name is required"
    }
  ]
}
```

### 4.3 Business conflict

HTTP 409:

```json
{
  "success": false,
  "message": "Invalid verification transition",
  "code": "INVALID_VERIFICATION_TRANSITION"
}
```

### 4.4 Paginated collection

```json
{
  "success": true,
  "message": "Vendors retrieved successfully",
  "data": {
    "items": [],
    "pagination": {
      "page": 1,
      "limit": 20,
      "totalItems": 0,
      "totalPages": 0
    }
  }
}
```

Pagination defaults:

- page: 1
- limit: 20
- maximum limit: 100
- maximum page: 10000

Pagination counts apply to the filtered dataset
before LIMIT and OFFSET.

Count and page results must use a consistent
database read snapshot.

Use deterministic sorting with an ID tie-breaker.

Unknown, repeated, or malformed query parameters
must be rejected.

## 5. Vendor Profile Management — V02

Required role: VENDOR.
Account status: ACTIVE.

Verification is not required to create or edit
the permitted fields of an owned store profile.

### 5.1 Endpoint registry

| Method | Path | Purpose |
|---|---|---|
| GET | /vendor/profile | Retrieve own store |
| POST | /vendor/profile | Create store |
| PATCH | /vendor/profile | Update store |
| POST | /vendor/profile/resubmit | Resubmit rejected store |

All paths are relative to /api.

### 5.2 VendorProfile DTO

```json
{
  "id": 1,
  "name": "Demo Event Equipment",
  "address": "Demo business address",
  "description": "Equipment supplier",
  "verificationStatus": "PENDING",
  "verificationEvidence": "Demo supplier reference",
  "verifiedBy": null,
  "verifiedAt": null
}
```

The verificationEvidence field is private.
It may appear only in the authenticated owner's
profile and authorized admin vendor detail.

Do not include it in public Marketplace responses.

Never expose credential values, session hashes,
password hashes, or unrestricted database rows.

### 5.3 GET /vendor/profile

Success: HTTP 200.

Message:

    Vendor profile retrieved successfully

Data: VendorProfile DTO.

If the authenticated vendor has no store:

HTTP 404
Code: VENDOR_PROFILE_NOT_FOUND

Frontend must display the profile setup state.
This is not an authentication failure.

### 5.4 POST /vendor/profile

Request body:

```json
{
  "name": "Demo Event Equipment",
  "address": "Demo business address",
  "description": "Equipment supplier",
  "verificationEvidence": "Demo supplier reference"
}
```

Validation:

| Field | Requirement |
|---|---|
| name | Required, trimmed, 1–120 characters |
| address | Optional nullable string, max 500 characters |
| description | Optional nullable string, max 2000 characters |
| verificationEvidence | Required, trimmed, 1–2000 characters |

Evidence is a private textual reference, note,
or link. File upload is outside this checkpoint.

The backend must not automatically fetch
or execute evidence links.

Do not permit credentials or access secrets
inside verification evidence.

Rules:

- One vendor account may own only one store.
- Owner ID comes from authenticated user.
- Initial verification status is PENDING.
- verifiedBy and verifiedAt are initially null.
- Clients cannot submit governance fields.
- Duplicate profile creation returns HTTP 409.
- Profile creation and audit record are atomic.

Success: HTTP 201.

Message:

    Vendor profile created successfully

Data: VendorProfile DTO.

Duplicate code: VENDOR_PROFILE_ALREADY_EXISTS.

### 5.5 PATCH /vendor/profile

Permitted fields:

- name
- address
- description
- verificationEvidence

At least one permitted field is required.

Unknown fields are rejected.

The vendor cannot modify:

- id
- userId
- verificationStatus
- verifiedBy
- verifiedAt
- role
- accountStatus

Rules:

PENDING:
Allow profile updates. Remain PENDING.

REJECTED:
Allow correction of profile and evidence.
Remain REJECTED until explicit resubmission.

VERIFIED:
Description-only changes retain verification.
Actual changes to store name, address,
or verification evidence return the store
to PENDING and clear approval metadata.

SUSPENDED:
Allow permitted profile corrections.
Remain SUSPENDED.
No self-reactivation.

A no-op change must not reset verification.

Profile changes and any automatic verification
transition must be recorded atomically.

Success: HTTP 200.

Message:

    Vendor profile updated successfully

Data: VendorProfile DTO.

### 5.6 POST /vendor/profile/resubmit

Request body:

```json
{}
```

Rules:

- Only an owned REJECTED store may resubmit.
- Meaningful evidence must be present.
- Transition REJECTED to PENDING.
- Clear previous approval metadata.
- Audit the transition.
- A SUSPENDED store cannot resubmit.
- Other invalid states return HTTP 409.

Success: HTTP 200.

Message:

    Vendor profile resubmitted successfully

Data: VendorProfile DTO.

## 6. Admin Vendor Verification — A02

Required role: ADMIN.
Account status: ACTIVE.

### 6.1 Endpoint registry

| Method | Path | Purpose |
|---|---|---|
| GET | /admin/vendors | List vendor stores |
| GET | /admin/vendors/:id | Vendor detail |
| PATCH | /admin/vendors/:id/verification | Update verification |

### 6.2 GET /admin/vendors

Supported query parameters:

| Parameter | Allowed values |
|---|---|
| search | Trimmed string, 1–100 characters |
| verificationStatus | PENDING, VERIFIED, REJECTED, SUSPENDED |
| accountStatus | ACTIVE, SUSPENDED |
| page | Positive integer |
| limit | Integer 1–100 |

Search performs a literal case-insensitive substring
match against store name, owner name, or owner email.

Filters combine using AND.

Default order: vendor ID descending.

Vendor list item:

```json
{
  "id": 1,
  "name": "Demo Event Equipment",
  "verificationStatus": "PENDING",
  "owner": {
    "id": 2,
    "name": "Demo Vendor Owner",
    "email": "vendor@example.com",
    "accountStatus": "ACTIVE"
  },
  "verifiedAt": null
}
```

Do not include verification evidence in list results.

Success: HTTP 200.

Message:

    Vendors retrieved successfully

Data: paginated collection.

### 6.3 GET /admin/vendors/:id

Success: HTTP 200.

Message:

    Vendor retrieved successfully

Data: VendorProfile DTO plus owner metadata.

Owner metadata contains only:

- id
- name
- email
- phone
- accountStatus

Private evidence is allowed in this detail endpoint.

Missing vendor:

HTTP 404
Code: VENDOR_NOT_FOUND

Do not fabricate submittedAt or createdAt
when the vendor schema does not provide them.

### 6.4 PATCH /admin/vendors/:id/verification

Request body:

```json
{
  "verificationStatus": "VERIFIED"
}
```

Allowed transitions:

| Current | Target | Actor |
|---|---|---|
| PENDING | VERIFIED | ADMIN |
| PENDING | REJECTED | ADMIN |
| VERIFIED | SUSPENDED | ADMIN |
| SUSPENDED | VERIFIED | ADMIN |

REJECTED to PENDING is handled by vendor
resubmission, not an arbitrary admin update.

Rules:

- Approval or reinstatement requires an ACTIVE
  owner account with role VENDOR.
- Meaningful evidence is required for approval.
- verifiedBy comes from the authenticated admin.
- verifiedAt is generated by the backend.
- Successful approval/reinstatement sets both
  approval metadata fields.
- Suspension preserves previous approval metadata.
- Rejected profiles have null approval metadata.
- Invalid or repeated transitions return HTTP 409.
- Verification mutation and audit are atomic.
- Re-read current status within the write transaction.
- No automatic account suspension.

The existing verifiedAt field represents approval
time, not the time of rejection or suspension.

Rejection and suspension reason storage requires
a separately approved persistence design.

Do not accept a reason field and silently discard it.
Until storage is implemented, reason capture is
explicitly unavailable.

Success: HTTP 200.

Message:

    Vendor verification updated successfully

Data: updated admin vendor detail.

## 7. Admin User Management — A03

Required role: ADMIN.
Account status: ACTIVE.

### 7.1 Endpoint registry

| Method | Path | Purpose |
|---|---|---|
| GET | /admin/users | List user accounts |
| GET | /admin/users/:id | User detail |
| PATCH | /admin/users/:id/status | Suspend or reactivate |

### 7.2 GET /admin/users

Supported query parameters:

| Parameter | Allowed values |
|---|---|
| search | Trimmed string, 1–100 characters |
| role | ADMIN, VENDOR, STUDENT |
| accountStatus | ACTIVE, SUSPENDED |
| page | Positive integer |
| limit | Integer 1–100 |

Search matches user name or email.

Default order: user ID descending.

User list item:

```json
{
  "id": 2,
  "name": "Demo Student",
  "email": "student@example.com",
  "role": "STUDENT",
  "accountStatus": "ACTIVE",
  "createdAt": "2026-12-16T00:00:00Z",
  "lastLoginAt": null
}
```

Success: HTTP 200.

Message:

    Users retrieved successfully

Data: paginated collection.

### 7.3 GET /admin/users/:id

Returns the user list DTO plus nullable phone.

Success: HTTP 200.

Message:

    User retrieved successfully

Missing user:

HTTP 404
Code: USER_NOT_FOUND

Never return password hashes or session records.

### 7.4 PATCH /admin/users/:id/status

Request body:

```json
{
  "accountStatus": "SUSPENDED"
}
```

Allowed transitions:

- ACTIVE to SUSPENDED
- SUSPENDED to ACTIVE

Only STUDENT and VENDOR target accounts
may be modified through this endpoint.

Restrictions:

- Admin accounts cannot be suspended here.
- Admin self-suspension is prohibited.
- No role modification.
- No password modification.
- No user deletion.
- Unknown body fields are rejected.

Suspension must execute atomically:

1. Verify current admin authorization.
2. Load target account.
3. Validate allowed transition.
4. Update account status.
5. Revoke all applicable active login sessions.
6. Write audit record.
7. Commit transaction.

If any required step fails, rollback the mutation.

Reactivation does not restore revoked sessions.
The user must authenticate again.

Suspending a vendor account does not change
its independent verification status.

Its products must become publicly unavailable
through account visibility rules.

Success: HTTP 200.

Message:

    User status updated successfully

Data: updated user detail.

## 8. Verification State Rules

| Verification | Edit profile | Publish products | Confirm new orders |
|---|---|---|---|
| PENDING | Yes | No | No |
| VERIFIED | Yes | Yes | Yes |
| REJECTED | Yes | No | No |
| SUSPENDED | Yes | No | No |

This table assumes an ACTIVE VENDOR account.

A SUSPENDED user account has no protected access.

Previously confirmed order fulfillment during
store-level suspension requires a dedicated
authorization contract in the Orders module.

Until implemented, do not provide a write bypass.

## 9. Error Code Registry

| HTTP | Code |
|---|---|
| 400 | VALIDATION_ERROR |
| 400 | INVALID_JSON |
| 401 | UNAUTHORIZED |
| 403 | FORBIDDEN |
| 403 | ADMIN_ACCOUNT_PROTECTED |
| 404 | VENDOR_PROFILE_NOT_FOUND |
| 404 | VENDOR_NOT_FOUND |
| 404 | USER_NOT_FOUND |
| 409 | VENDOR_PROFILE_ALREADY_EXISTS |
| 409 | INVALID_VERIFICATION_TRANSITION |
| 409 | INVALID_ACCOUNT_STATUS_TRANSITION |
| 409 | VERIFICATION_EVIDENCE_REQUIRED |
| 409 | VENDOR_OWNER_NOT_ELIGIBLE |
| 429 | RATE_LIMITED |
| 500 | INTERNAL_SERVER_ERROR |
| 503 | INTERNAL_SERVER_ERROR |

Use the existing AppError and response utilities.

Never expose SQL statements, stack traces,
internal filesystem paths, or credentials
in HTTP error responses.

## 10. Repository Responsibilities

Repository factory and method names in this
section are proposed interfaces.

Confirm implementation ownership with Dafa
before creating overlapping repository code.

### 10.1 Vendor Management Repository

Suggested factory:

    createVendorManagementRepository(db)

Required capabilities:

- findByOwnerId(userId)
- findById(vendorId)
- createProfile(userId, profile)
- updateProfile(vendorId, changes)
- updateVerification(vendorId, changes)
- listForAdmin(filters)

### 10.2 User Management Repository

Suggested factory:

    createUserManagementRepository(db)

Required capabilities:

- findById(userId)
- listForAdmin(filters)
- updateAccountStatus(userId, accountStatus)

Reuse existing authentication repositories
where their interfaces are suitable.

Do not create duplicate account or session
persistence implementations.

### 10.3 Existing shared dependencies

Reuse:

- Authentication middleware
- RBAC middleware
- Session repository
- Activity log repository
- Synchronous write transaction runner
- Standard response utility
- AppError
- Existing error handler

Repository queries must be parameterized.

Repositories must not receive Express req/res.

Services own multi-step write transactions.

Repository methods must not start nested
transactions inside service-owned transactions.

## 11. Database Mapping

### 11.1 Vendor profile

| API field | Database field |
|---|---|
| id | vendors.vendor_id |
| ownerId | vendors.user_id |
| name | vendors.nama_vendor |
| address | vendors.alamat |
| description | vendors.deskripsi |
| verificationStatus | vendors.status_verifikasi |
| verificationEvidence | vendors.bukti_supplier |
| verifiedBy | vendors.verified_by |
| verifiedAt | vendors.verified_at |

### 11.2 User management

| API field | Database field |
|---|---|
| id | users.user_id |
| name | users.nama |
| email | users.email |
| phone | users.no_hp |
| role | users.role |
| accountStatus | users.status_akun |
| createdAt | users.created_at |
| lastLoginAt | users.last_login_at |

Verify mappings against the actual merged
schema before implementing repository SQL.

No new tables or columns are authorized
by this document.

## 12. Audit Requirements

Proposed action identifiers:

- VENDOR_PROFILE_CREATED
- VENDOR_PROFILE_UPDATED
- VENDOR_PROFILE_RESUBMITTED
- VENDOR_VERIFICATION_APPROVED
- VENDOR_VERIFICATION_REJECTED
- VENDOR_VERIFICATION_SUSPENDED
- VENDOR_VERIFICATION_REINSTATED
- USER_ACCOUNT_SUSPENDED
- USER_ACCOUNT_REACTIVATED

Every successful governance mutation must
persist actor, target, action, result,
and timestamp using the existing audit design.

Vendor actions may target the store owner
where the audit schema supports user targets only.

Confirm supported action values and target semantics
against the merged activity_logs schema.

Do not store verification evidence, passwords,
or session tokens inside audit messages.

## 13. Future Module 04 Endpoints

The following are reserved route proposals.
Detailed payload contracts remain pending.

| Scope | Proposed route |
|---|---|
| Admin overview | GET /admin/dashboard/overview |
| Vendor overview | GET /vendor/dashboard/overview |
| Vendor products | GET /vendor/products |
| Create product | POST /vendor/products |
| Own product detail | GET /vendor/products/:id |
| Update product | PATCH /vendor/products/:id |
| Update publication | PATCH /vendor/products/:id/publication |
| Replace price tiers | PUT /vendor/products/:id/price-tiers |
| Admin product monitoring | GET /admin/products |
| Admin product detail | GET /admin/products/:id |
| Admin product moderation | PATCH /admin/products/:id/moderation |

Product and tier management must comply with
Marketplace API Contract and database schema v1.

Admin moderation and vendor deactivation
must be distinguishable.

Do not enable vendor reactivation of
admin-disabled products until a durable
moderation guard is implemented.

Transaction type is immutable once assigned.

Rental capacity reductions must respect
existing reservations.

Order monitoring, fulfillment, quotations,
reviews, and advanced analytics receive
separate module contracts.

## 14. Acceptance Tests

| ID | Scenario | Expected |
|---|---|---|
| AV01 | Guest requests protected endpoint | 401 |
| AV02 | Student requests Admin endpoint | 403 |
| AV03 | Vendor requests Admin endpoint | 403 |
| AV04 | Vendor without profile requests own profile | 404 |
| AV05 | Vendor creates valid profile | 201, PENDING |
| AV06 | Vendor creates duplicate profile | 409 |
| AV07 | Vendor submits verificationStatus directly | 400 |
| AV08 | Vendor updates allowed description | 200 |
| AV09 | Verified vendor changes material evidence | PENDING |
| AV10 | Rejected vendor resubmits | PENDING |
| AV11 | Suspended store attempts self-reactivation | 409 |
| AV12 | Admin approves eligible pending vendor | VERIFIED |
| AV13 | Admin approves without valid evidence | 409 |
| AV14 | Admin approves suspended owner | 409 |
| AV15 | Admin performs invalid verification transition | 409 |
| AV16 | Admin suspends verified store | SUSPENDED |
| AV17 | Admin suspends student account | Account suspended, sessions revoked |
| AV18 | Admin suspends vendor account | Account suspended, sessions revoked |
| AV19 | Admin attempts to suspend admin account | 403 |
| AV20 | Suspended user attempts authentication | 401 |
| AV21 | Revoked session requests protected resource | 401 |
| AV22 | Admin reactivates user | ACTIVE, fresh login required |
| AV23 | Audit write fails during status mutation | Full rollback |
| AV24 | Session revocation fails during suspension | Full rollback |
| AV25 | Admin filters and paginates vendors | Correct rows and count |
| AV26 | Admin filters and paginates users | Correct rows and count |
| AV27 | Vendor proof requested from public catalog | No private evidence |
| AV28 | Suspended vendor owner has active listings | Listings hidden |
| AV29 | Verification transition races with account suspension | Consistent serialized state |
| AV30 | Response contains internal sensitive fields | Test failure |

All tests use fictional fixtures and isolated
test databases.

## 15. Implementation Sequence

1. Core management contract review.
2. Validate actual schema and auth interfaces.
3. Request validation.
4. DTO mapping.
5. Repository coordination.
6. Vendor profile service.
7. Admin vendor verification service.
8. Admin user management service.
9. Controller and protected router.
10. Actual SQLite integration tests.
11. Postman and full regression.
12. Security screening and reviewed pull request.
13. Frontend integration.

## 16. Definition of Done

An endpoint is integrated only when:

- Actual SQLite persistence is available.
- Authentication and RBAC are enforced.
- Ownership is enforced.
- Sensitive fields are excluded.
- Invalid transitions are rejected.
- Required mutations are atomic.
- Automated tests pass.
- Full regression passes.
- No credentials are committed.
- Pull request is reviewed.
- Frontend uses the actual API without mock fallback.

## 17. Pending Decisions

Before implementation, coordinate:

1. Verification reason persistence.
2. Audit action and target compatibility.
3. Admin product moderation lock.
4. Vendor repository ownership.
5. Fulfillment permissions during store suspension.
6. Final product publication and capacity rules.
7. Private versus public address semantics.

These pending decisions must not be bypassed
through invented fields, unsafe authorization,
or fake successful API responses.


## 18. Implementation Binding — Core Management

Date: 16 December 2026

This section defines implementation decisions
following inspection of the merged database
schema and existing authentication repositories.

Where earlier sections contain proposed repository
interfaces, this section takes precedence.

### 18.1 Implementation Ownership

Arqam owns protected management API implementation.

Dafa owns public catalog repositories and
database migration coordination.

Repository boundaries:

- repositories/products.mjs: Dafa
- repositories/categories.mjs: Dafa
- repositories/vendors.mjs: Dafa
- repositories/vendor-management.mjs: Arqam
- repositories/users.mjs extensions: Arqam
- repositories/sessions.mjs extensions: Arqam
- repositories/activity-logs.mjs extensions: Arqam

Public vendor repositories must never return
private verification evidence.

Management repositories use the same database
connection without duplicating tables.

No unapproved database schema modification.

### 18.2 Users Repository

Extend the existing createUsersRepository(db).

Preserve all existing methods and return types:

- findUserByEmail(email)
- findUserById(userId)
- createUser(data)
- updateLastLogin(userId, timestamp)

Add the following synchronous methods:

listUsersForAdmin(filters)

Input:

- search?: string
- role?: ADMIN | VENDOR | STUDENT
- accountStatus?: ACTIVE | SUSPENDED
- limit: number
- offset: number

Output:

    {
      rows: AdminUserListRow[],
      totalItems: number
    }

AdminUserListRow:

    {
      id: number,
      name: string,
      email: string,
      role: string,
      accountStatus: string,
      createdAt: string,
      lastLoginAt: string | null
    }

findUserDetailForAdmin(userId)

Output:

    AdminUserDetailRow | null

AdminUserDetailRow contains all list fields
plus nullable phone.

updateAccountStatus(
  userId,
  expectedStatus,
  nextStatus
)

Output:

    number of affected rows

The status update must include the expected
current status in its WHERE condition.

The target role must be STUDENT or VENDOR.

Exactly one affected row is required for
a successful status transition.

Do not select password_hash for management DTOs.

### 18.3 Vendor Management Repository

Create:

    createVendorManagementRepository(db)

All methods are synchronous.

Required methods:

    findByOwnerId(userId)
    findById(vendorId)
    createProfile(userId, profile)
    updateProfile(vendorId, changes)
    updateVerification(vendorId, changes)
    listForAdmin(filters)

findByOwnerId and findById return:

    VendorManagementRow | null

VendorManagementRow:

    {
      id: number,
      userId: number,
      name: string,
      address: string | null,
      description: string | null,
      verificationStatus: string,
      verificationEvidence: string | null,
      verifiedBy: number | null,
      verifiedAt: string | null,
      owner: {
        id: number,
        name: string,
        email: string,
        phone: string | null,
        role: string,
        accountStatus: string
      }
    }

This is an internal management row, not a
public Marketplace DTO.

Use explicit SQL column selection.

createProfile(userId, profile):

- Receives validated profile fields.
- Owner ID is derived from authenticated actor.
- Initial status is always PENDING.
- Approval metadata is initially null.
- Returns the inserted VendorManagementRow.
- Duplicate owner constraint maps to
  VENDOR_PROFILE_ALREADY_EXISTS.

updateProfile(vendorId, changes):

- Receives service-approved profile fields.
- May include verificationStatus and approval
  metadata only for service-controlled transitions.
- Never bind arbitrary client body properties
  directly into SQL.
- Returns number of affected rows.

updateVerification(vendorId, changes):

Internal changes:

    {
      expectedStatus: string,
      verificationStatus: string,
      verifiedBy: number | null,
      verifiedAt: string | null
    }

Returns number of affected rows.

Exactly one affected row is required for a
successful mutation.

listForAdmin(filters):

Input:

- search?: string
- verificationStatus?: string
- accountStatus?: string
- limit: number
- offset: number

Output:

    {
      rows: AdminVendorListRow[],
      totalItems: number
    }

AdminVendorListRow:

    {
      id: number,
      name: string,
      verificationStatus: string,
      owner: {
        id: number,
        name: string,
        email: string,
        accountStatus: string
      },
      verifiedAt: string | null
    }

Evidence must not be selected for list responses.

Both admin listing repositories must provide
consistent count and page snapshots.

Search uses literal ASCII case-insensitive
substring matching.

Escape LIKE wildcard characters when using LIKE.
All SQL values must use bound parameters.

Default sort is ID descending.

### 18.4 Session Repository

Reuse:

    revokeAllUserSessions(userId, timestamp)

The existing method revokes every unrevoked
session for the target user.

This includes LOGIN and RESET sessions and
expired but unrevoked sessions.

A return value of zero is valid when there
are no sessions requiring revocation.

Add an internal synchronous method:

    findSessionById(sessionId)

Output:

    SessionRecord | null

Use the existing session record shape:

    {
      sessionId: number,
      userId: number,
      purpose: string,
      expiresAt: string,
      revokedAt: string | null,
      user: {
        id: number,
        name: string,
        email: string,
        role: string,
        statusAkun: string
      }
    }

Never return session records through
management HTTP endpoints.

### 18.5 Transactional Authorization

Reuse createTransactionRunner(db).

All management mutations execute synchronously
inside a service-owned BEGIN IMMEDIATE transaction.

Before modifying data, reload the actor session
using the trusted req.auth.sessionId.

Validate:

- Session belongs to req.auth.userId.
- Session purpose is LOGIN.
- Session is not revoked or expired.
- Actor account remains ACTIVE.
- Actor has the required role.
- Vendor ownership is valid where applicable.

Invalid session returns HTTP 401.

Insufficient role returns HTTP 403.

Do not rely only on an earlier middleware check
for sensitive mutations.

Read target state, validate transitions,
perform mutation, write audit, and retrieve
the authoritative result within the transaction.

No asynchronous callback.
No nested write transaction.
No external network operation inside transaction.

### 18.6 Activity Log Repository

Extend the existing explicit ACTIONS allowlist.

Preserve:

- REGISTER
- LOGIN
- LOGOUT

Add:

- VENDOR_PROFILE_CREATED
- VENDOR_PROFILE_UPDATED
- VENDOR_PROFILE_RESUBMITTED
- VENDOR_VERIFICATION_REVIEW_REQUIRED
- VENDOR_VERIFICATION_APPROVED
- VENDOR_VERIFICATION_REJECTED
- VENDOR_VERIFICATION_SUSPENDED
- VENDOR_VERIFICATION_REINSTATED
- USER_ACCOUNT_SUSPENDED
- USER_ACCOUNT_REACTIVATED

Preserve existing RESULTS:

- SUCCESS
- FAILED

Use existing method:

    createActivityLog({
      actorId,
      targetUserId,
      action,
      result
    })

For vendor actions, targetUserId refers to
the store owner, not vendor_id.

For account actions, targetUserId refers to
the affected user account.

Successful mutations require successful audit
insertion within the same transaction.

A material profile change triggering review
must record VENDOR_VERIFICATION_REVIEW_REQUIRED
in addition to the profile update action.

Do not store evidence content or credentials
inside audit fields.

Failed governance attempt auditing may be
specified separately.

### 18.7 Account Suspension

The suspension transaction must:

1. Revalidate the authenticated admin.
2. Read and validate the target account.
3. Update ACTIVE to SUSPENDED.
4. Revoke all unrevoked target sessions.
5. Insert USER_ACCOUNT_SUSPENDED audit.
6. Retrieve updated user detail.
7. Commit.

If any required step fails, rollback all changes.

Do not change vendor verification status.

Reactivation does not restore revoked sessions.

All new protected requests must authenticate
against the current account and session state.

### 18.8 Verification and Profile Rules

Approval and reinstatement require:

- Owner role VENDOR.
- Owner account ACTIVE.
- Non-empty valid verification evidence.
- Legal verification state transition.

Verified profile material fields:

- name
- address
- verificationEvidence

Compare normalized values before deciding
whether a material change occurred.

An actual material change to a VERIFIED store
returns its verification state to PENDING.

Clear verifiedBy and verifiedAt.

Description-only changes and no-op changes
do not reset verification.

A SUSPENDED store with an ACTIVE account
may correct its profile.

The store remains SUSPENDED until an eligible
admin reinstatement.

Reinstatement requires review of current
profile and evidence, not historical approval.

Legacy missing evidence may be returned as null.
Creation and explicit evidence updates require
a meaningful non-empty reference.

### 18.9 Persistence Limitations

The current schema does not contain a dedicated
verification reason field.

Do not accept mandatory rejection or suspension
reason fields until durable storage is approved.

Frontend MOCK reasons and detailed history must
not be presented as persisted API data.

Existing activity logs can record action,
actor, target, result, and timestamp.

No fabricated submittedAt or reason field.

Treat vendor address as private by default.
Public address disclosure requires an explicitly
approved public business address policy.

### 18.10 Additional Regression Requirements

- Existing authentication tests remain passing.
- Existing repository methods remain compatible.
- Unknown audit actions remain rejected.
- All new governance audit actions are accepted.
- Zero-session suspension succeeds.
- Audit failure rolls back account suspension.
- Session revocation failure rolls back suspension.
- Revoked and expired actor sessions cannot mutate.
- Suspended owner cannot receive approval.
- Material VERIFIED profile update triggers review.
- Description-only and no-op update retain status.
- SUSPENDED store cannot self-reactivate.
- SUSPENDED store with ACTIVE owner can edit profile.
- Private vendor evidence never enters public DTOs.
- Management list count and page remain consistent.
- Invalid state transitions do not modify data.

All integration tests must use isolated SQLite
databases and fictional fixtures.


## 19. Frontend Integration Clarifications

Date: 16 December 2026
Version: 1.0.0-rc.2

This section records decisions following the
frontend contract review for A02, V02, and A03.

Where earlier sections conflict with these
clarifications, Section 19 takes precedence.

### 19.1 Summary Cards

Aggregate endpoints for A02 and A03 will be
specified in a subsequent checkpoint.

Until available:

- Summary cards are unavailable in API mode.
- Do not fabricate aggregate values.
- Do not calculate platform totals from a
  single paginated response.
- Explicit MOCK mode may retain demo summaries.

### 19.2 Search and Sorting

Admin vendor search supports:

- Store name
- Owner name
- Owner email

Admin user search supports:

- User name
- User email

Direct ID search is not supported in this version.

Default sorting remains ID descending.

Unsupported sorting parameters must be rejected.
Frontend must disable unsupported options
in API mode.

### 19.3 Governance Reasons

Reason fields for vendor rejection, vendor
suspension, and account suspension are not
supported by the current persistence contract.

Frontend must disable reason inputs in API mode.

Do not send unsupported reason fields.
Do not silently discard submitted reasons.
Do not display MOCK reasons as persisted data.

### 19.4 Vendor Profile Ownership

GET /vendor/profile returns VendorProfile DTO
without nested owner metadata.

The authenticated user is obtained from the
existing shared AuthProvider.

Admin Vendor Detail includes owner metadata:

    {
      id: number,
      name: string,
      email: string,
      phone: string | null,
      role: string,
      accountStatus: string
    }

The owner.role field is explicitly supported
in Admin Vendor Detail.

Backend remains responsible for authorization.

### 19.5 Out-of-Range Pagination

A valid page beyond the available result set
returns HTTP 200.

The response contains:

- items: []
- Requested page
- Requested limit
- Actual totalItems
- Actual totalPages

Invalid page or limit parameters return HTTP 400.

An empty result set has totalPages equal to zero.

### 19.6 Verification Resubmission

A REJECTED vendor may resubmit using existing
verification evidence if that evidence remains
valid and meaningful.

Replacing evidence is not mandatory.

Evidence corrections use PATCH /vendor/profile.

Resubmission uses:

    POST /vendor/profile/resubmit

Request body:

    {}

Successful resubmission changes REJECTED
to PENDING and clears approval metadata.

### 19.7 Nullable String Normalization

For address and description:

- null remains null.
- Empty string becomes null.
- Whitespace-only string becomes null.
- Non-empty strings are trimmed.

For PATCH requests, omitted fields remain unchanged.

Store name and verification evidence cannot
be null or empty when explicitly provided.

Material changes are determined by comparing
normalized values.

### 19.8 Optimistic Concurrency

RC.2 does not yet expose an HTTP version field
or optimistic concurrency request parameter.

Frontend must not send expectedVersion or
other unsupported concurrency fields.

Existing MOCK snapshot protection may remain.

A stale verification review can occur when
an admin reads evidence and the vendor changes
that evidence before the admin approves it.

Transactional status checks alone do not
prevent this scenario.

A server-side HTTP precondition mechanism
must be specified, implemented, and tested
before enabling real admin verification mutations.

Potential approaches include ETag / If-Match
or a durable revision identifier.

No concurrency field or schema change is
authorized until its design is reviewed.

### 19.9 Frontend Adapter Requirements

Preserve existing dashboard UI components,
hooks, and adapter separation.

API mode must use:

- Shared authentication context.
- Shared API client.
- Numeric API identifiers.
- Contract-compliant request bodies.
- Contract-compliant response mapping.
- Authoritative backend state after mutations.

Do not introduce a separate authentication system.

Do not silently fall back to MOCK data
when a real API request fails.

### 19.10 Additional Acceptance Criteria

AV31:
A valid out-of-range page returns HTTP 200
with empty items and correct pagination.

AV32:
Empty and whitespace-only nullable strings
are normalized to null.

AV33:
An omitted PATCH field remains unchanged.

AV34:
A rejected vendor can resubmit using valid
existing evidence.

AV35:
Unsupported sorting, reason, and version
fields are rejected.

AV36:
Admin Vendor Detail includes owner.role.

AV37:
VendorProfile DTO does not include owner metadata.

AV38:
Unavailable aggregate data is not fabricated
in frontend API mode.

AV39:
Approval based on stale verification evidence
must be prevented before enabling real
verification mutations.

## AV39 Integration Amendment — CI01-E

- GET /api/admin/vendors/:id returns a strong opaque ETag
  when AV39 is approved and configured.
- PATCH /api/admin/vendors/:id/verification requires
  exactly one strong If-Match from the reviewed GET.
- Missing header: 428 PRECONDITION_REQUIRED.
- Malformed, duplicate, wildcard or list: 400 VALIDATION_ERROR.
- Weak or stale tag: 412 PRECONDITION_FAILED.
- Existing authorization and business-error precedence applies.
- Successful PATCH returns 200 without an ETag.
- Fetch and explicitly review fresh detail before another mutation.
- Request and response DTOs remain unchanged.
- CORS exposes ETag and Retry-After.
- Cache-Control remains no-store.
- AV39_ETAG_KEY and AV39_ETAG_EPOCH are server-only.
- Provision a random canonical base64url key of at least 32 bytes.
- Keep key and epoch consistent across workers.
- Change epoch when restoring database snapshots.
- Operational activation remains disabled pending approval.
