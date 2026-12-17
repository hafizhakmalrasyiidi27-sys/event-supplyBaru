import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { createTransactionRunner } from "../database/transaction.mjs";
import { mapAdminVendorDetail, mapAdminVendorListItem } from "../utils/management-mapper.mjs";
import { createActivityLogsRepository } from "./activity-logs.mjs";
import { createUsersRepository } from "./users.mjs";
import { createVendorManagementRepository } from "./vendor-management.mjs";

const SCHEMA = readFileSync(new URL("../database/schema.sql", import.meta.url), "utf8");
const STAMP = "2026-12-16T10:30:00.123Z";
const PAGE = { limit: 20, offset: 0 };
const PROFILE = { name: "Fixture Store", verificationEvidence: "Private fixture reference" };

function connect(path) {
  return new DatabaseSync(path, { enableForeignKeyConstraints: true });
}

function setup(t) {
  const db = connect(":memory:");
  t.after(() => db.close());
  db.exec(SCHEMA);
  return {
    db,
    users: createUsersRepository(db),
    vendors: createVendorManagementRepository(db),
  };
}

function addUser(users, label, fields = {}) {
  return users.createUser({
    name: `Fixture ${label}`,
    email: `${label}@example.invalid`,
    role: "VENDOR",
    passwordHash: "fictional-hash-marker",
    ...fields,
  });
}

test("create and both find methods return the exact management row", (t) => {
  const { users, vendors } = setup(t);
  const owner = addUser(users, "owner", { phone: "+12025550123" });
  const created = vendors.createProfile(owner.id, { ...PROFILE, address: "Fixture address" });
  assert.ok(Number.isSafeInteger(created.id) && created.id > 0);
  const expected = {
    id: created.id,
    userId: owner.id,
    name: PROFILE.name,
    address: "Fixture address",
    description: null,
    verificationStatus: "PENDING",
    verificationEvidence: PROFILE.verificationEvidence,
    verifiedBy: null,
    verifiedAt: null,
    owner: {
      id: owner.id, name: owner.name, email: owner.email, phone: "+12025550123",
      role: "VENDOR", accountStatus: "ACTIVE",
    },
  };
  assert.deepEqual(created, expected);
  assert.deepEqual(vendors.findByOwnerId(owner.id), expected);
  assert.deepEqual(vendors.findById(created.id), expected);
  assert.equal(mapAdminVendorDetail(created).verificationEvidence, PROFILE.verificationEvidence);
  assert.equal(users.findUserById(owner.id).statusAkun, "ACTIVE");
});

test("find methods return null for unknown or invalid identifiers", (t) => {
  const { vendors } = setup(t);
  for (const id of [999, 0, -1, 1.5, "1", null, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(vendors.findByOwnerId(id), null);
    assert.equal(vendors.findById(id), null);
  }
});

test("creation rejects unsupported fields and invalid explicit profile values", (t) => {
  const { users, vendors } = setup(t);
  const owner = addUser(users, "create-invalid");
  for (const input of [
    null, {}, { ...PROFILE, userId: 9 }, { ...PROFILE, verificationStatus: "VERIFIED" },
    { ...PROFILE, verifiedAt: STAMP }, { ...PROFILE, verifiedBy: 9 },
    { ...PROFILE, name: " " }, { ...PROFILE, verificationEvidence: null },
  ]) {
    assert.throws(() => vendors.createProfile(owner.id, input), TypeError);
  }
  assert.throws(() => vendors.createProfile(0, PROFILE), TypeError);
  assert.equal(vendors.findByOwnerId(owner.id), null);
});

test("actual SQLite duplicate ownership maps to a safe error and foreign key failure stays distinct", (t) => {
  const { db, users, vendors } = setup(t);
  const owner = addUser(users, "duplicate");
  const first = vendors.createProfile(owner.id, PROFILE);

  assert.throws(() => vendors.createProfile(owner.id, { ...PROFILE, name: "Other fixture" }), {
    code: "VENDOR_PROFILE_ALREADY_EXISTS", message: "Profil vendor sudah ada",
  });
  assert.throws(() => vendors.createProfile(999, PROFILE), {
    code: "ERR_SQLITE_ERROR", errcode: 787,
  });
  assert.deepEqual(vendors.findByOwnerId(owner.id), first);
  assert.equal(db.prepare("SELECT COUNT(*) AS total FROM vendors").get().total, 1);
});

test("duplicate mapping requires the exact SQLite extended code and column", (t) => {
  const { db } = setup(t);
  const cases = [
    new Error("UNIQUE constraint failed: vendors.user_id"),
    Object.assign(new Error("UNIQUE constraint failed: vendors.user_id"), {
      code: "ERR_SQLITE_ERROR", errcode: 1555,
    }),
    Object.assign(new Error("UNIQUE constraint failed: vendors.nama_vendor"), {
      code: "ERR_SQLITE_ERROR", errcode: 2067,
    }),
    Object.assign(new Error("UNIQUE constraint failed: vendors.user_id, vendors.nama_vendor"), {
      code: "ERR_SQLITE_ERROR", errcode: 2067,
    }),
  ];

  for (const original of cases) {
    const repo = createVendorManagementRepository({
      prepare(sql) {
        if (sql.startsWith("INSERT INTO vendors")) {
          return { run() { throw original; } };
        }
        return db.prepare(sql);
      },
    });
    assert.throws(() => repo.createProfile(1, PROFILE), error => error === original);
  }
});

test("legacy nullable evidence and partial approval metadata remain readable", (t) => {
  const { db, users, vendors } = setup(t);
  const approver = addUser(users, "legacy-admin", { role: "ADMIN" });
  const insert = db.prepare(
    `INSERT INTO vendors (user_id, nama_vendor, status_verifikasi, verified_by, verified_at)
     VALUES (?, ?, ?, ?, ?)`
  );

  let label = 0;
  for (const status of ["VERIFIED", "SUSPENDED"]) {
    for (const [verifiedBy, verifiedAt] of [[null, null], [approver.id, null], [null, STAMP]]) {
      const owner = addUser(users, `legacy-${++label}`);
      insert.run(owner.id, PROFILE.name, status, verifiedBy, verifiedAt);
      const row = vendors.findByOwnerId(owner.id);
      const listItem = vendors.listForAdmin(PAGE).rows.find(item => item.id === row.id);
      assert.deepEqual(
        [row.verificationStatus, row.verificationEvidence, row.verifiedBy, row.verifiedAt],
        [status, null, verifiedBy, verifiedAt]
      );
      assert.equal(row.owner.phone, null);
      assert.equal(mapAdminVendorDetail(row).verifiedAt, verifiedAt);
      assert.equal(mapAdminVendorListItem(listItem).verifiedAt, verifiedAt);
    }
  }
});

test("profile patch preserves omitted fields and accepts internal approval resets", (t) => {
  const { users, vendors } = setup(t);
  const owner = addUser(users, "patch-owner");
  const admin = addUser(users, "patch-admin", { role: "ADMIN" });
  const { id } = vendors.createProfile(owner.id, { ...PROFILE, address: "Initial address" });
  assert.equal(vendors.updateVerification(id, {
    expectedStatus: "PENDING", verificationStatus: "VERIFIED", verifiedBy: admin.id, verifiedAt: STAMP,
  }), 1);

  assert.equal(vendors.updateProfile(id, { description: "Fixture note" }), 1);
  const before = vendors.findById(id);
  assert.equal(before.verificationStatus, "VERIFIED");
  assert.equal(before.verifiedAt, STAMP);
  assert.equal(before.address, "Initial address");

  assert.equal(vendors.updateProfile(id, {
    address: null, verificationStatus: "PENDING", verifiedBy: null, verifiedAt: null,
  }), 1);
  assert.deepEqual(vendors.findById(id), {
    ...before, address: null, verificationStatus: "PENDING", verifiedBy: null, verifiedAt: null,
  });
  assert.equal(vendors.updateProfile(999, { name: "Missing fixture" }), 0);
});

test("invalid and unlisted patch fields leave the vendor row unchanged", (t) => {
  const { users, vendors } = setup(t);
  const owner = addUser(users, "patch-invalid");
  const before = vendors.createProfile(owner.id, PROFILE);

  for (const change of [
    {}, { userId: 99 }, { owner: {} }, { bukti_supplier: "fixture" }, { nama_vendor: "fixture" },
    { "name, status_verifikasi": "fixture" }, { description: undefined }, { verificationEvidence: " " },
    { verificationStatus: "UNKNOWN" }, { verifiedBy: 0 }, { verifiedAt: "2026-02-30T00:00:00Z" },
  ]) {
    assert.throws(() => vendors.updateProfile(before.id, change), TypeError);
  }
  assert.throws(() => vendors.updateProfile("1", { name: "Fixture" }), TypeError);
  assert.deepEqual(vendors.findById(before.id), before);
});

test("verification update checks expected status and binds complete metadata", (t) => {
  const { users, vendors } = setup(t);
  const owner = addUser(users, "verify-owner");
  const admin = addUser(users, "verify-admin", { role: "ADMIN" });
  const before = vendors.createProfile(owner.id, PROFILE);
  const approval = {
    expectedStatus: "PENDING", verificationStatus: "VERIFIED", verifiedBy: admin.id, verifiedAt: STAMP,
  };

  assert.equal(vendors.updateVerification(999, approval), 0);
  assert.equal(vendors.updateVerification(before.id, { ...approval, expectedStatus: "REJECTED" }), 0);
  assert.deepEqual(vendors.findById(before.id), before);
  assert.equal(vendors.updateVerification(before.id, approval), 1);
  const approved = vendors.findById(before.id);
  assert.deepEqual(approved, {
    ...before, verificationStatus: "VERIFIED", verifiedBy: admin.id, verifiedAt: STAMP,
  });
  assert.equal(vendors.updateVerification(before.id, approval), 0);

  for (const change of [
    { ...approval, verifiedAt: undefined }, { ...approval, verifiedBy: "1" },
    { ...approval, expectedStatus: "OTHER" }, { ...approval, verificationEvidence: "extra" },
  ]) {
    assert.throws(() => vendors.updateVerification(before.id, change), TypeError);
  }

  assert.throws(() => vendors.updateVerification(before.id, {
    ...approval, expectedStatus: "VERIFIED", verifiedBy: 999,
  }), { code: "ERR_SQLITE_ERROR", errcode: 787 });
  assert.deepEqual(vendors.findById(before.id), approved);
});

test("admin pages use a narrow SQL projection and retain the total past the last page", (t) => {
  const { db, users } = setup(t);
  const queries = [];
  const vendors = createVendorManagementRepository({
    prepare(sql) {
      queries.push(sql);
      return db.prepare(sql);
    },
  });
  const first = vendors.createProfile(addUser(users, "page-first").id, PROFILE);
  const owner = addUser(users, "page-second", { phone: "+12025550123" });
  const second = vendors.createProfile(owner.id, { ...PROFILE, name: "Other fixture" });
  queries.length = 0;

  assert.deepEqual(vendors.listForAdmin({ limit: 1, offset: 0 }), {
    totalItems: 2,
    rows: [{
      id: second.id, name: second.name, verificationStatus: "PENDING", verifiedAt: null,
      owner: { id: owner.id, name: owner.name, email: owner.email, accountStatus: "ACTIVE" },
    }],
  });
  assert.equal(queries.length, 1);
  assert.doesNotMatch(queries[0], /\b(?:bukti_supplier|no_hp|password_hash|token_hash|verified_by)\b/i);
  assert.equal(vendors.listForAdmin({ limit: 1, offset: 1 }).rows[0].id, first.id);
  assert.deepEqual(vendors.listForAdmin({ limit: 1, offset: 2 }), { rows: [], totalItems: 2 });
  assert.deepEqual(vendors.listForAdmin({ ...PAGE, search: "No match fixture" }), { rows: [], totalItems: 0 });
});

test("admin search ORs three sources and ANDs both status filters", (t) => {
  const { users, vendors } = setup(t);
  const byStore = vendors.createProfile(addUser(users, "shop").id, { ...PROFILE, name: "MiXeD store" });
  const byOwner = vendors.createProfile(addUser(users, "name", { name: "Mixed owner" }).id, PROFILE);
  const byEmail = vendors.createProfile(addUser(users, "mixed-email", { name: "Other owner" }).id, PROFILE);
  const rejected = vendors.createProfile(addUser(users, "mixed-rejected").id, PROFILE);
  const suspended = addUser(users, "mixed-suspended");
  vendors.createProfile(suspended.id, PROFILE);
  users.updateAccountStatus(suspended.id, "ACTIVE", "SUSPENDED");
  vendors.updateVerification(rejected.id, {
    expectedStatus: "PENDING", verificationStatus: "REJECTED", verifiedBy: null, verifiedAt: null,
  });

  const result = vendors.listForAdmin({
    ...PAGE, search: "  MIXED ", verificationStatus: "PENDING", accountStatus: "ACTIVE",
  });
  assert.equal(result.totalItems, 3);
  assert.deepEqual(result.rows.map(item => item.id), [byEmail.id, byOwner.id, byStore.id]);
});

test("admin search treats special characters literally and folds ASCII only", (t) => {
  const { users, vendors } = setup(t);
  const name = "ÉQUIPE 50%_off \\ O'Neil -- note";
  const literal = vendors.createProfile(addUser(users, "literal").id, { ...PROFILE, name });
  vendors.createProfile(addUser(users, "plain").id, { ...PROFILE, name: "Fixture 50XXoff" });
  for (const search of ["Équipe", "%", "_", "\\", "O'Neil -- note"]) {
    assert.deepEqual(vendors.listForAdmin({ ...PAGE, search }).rows.map(row => row.id), [literal.id]);
  }
  for (const search of ["équipe", "O'Neil -- other"]) {
    assert.equal(vendors.listForAdmin({ ...PAGE, search }).totalItems, 0);
  }
});

test("admin list rejects malformed filters", (t) => {
  const { vendors } = setup(t);
  for (const filters of [
    null, [], {}, { ...PAGE, offset: -1 }, { ...PAGE, limit: 101 },
    { ...PAGE, offset: Number.MAX_SAFE_INTEGER + 1 }, { ...PAGE, search: " " },
    { ...PAGE, search: ["fixture"] }, { ...PAGE, search: "a".repeat(101) },
    { ...PAGE, verificationStatus: "pending" }, { ...PAGE, accountStatus: "UNKNOWN" },
  ]) {
    assert.throws(() => vendors.listForAdmin(filters), TypeError);
  }
});

test("WAL commit during search changes only the next count and page", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "event-supply-cp03-"));
  const file = join(directory, "vendors.sqlite");
  let reader;
  let writer;
  t.after(() => {
    try {
      reader?.close();
    } finally {
      try {
        writer?.close();
      } finally {
        rmSync(directory, { recursive: true });
      }
    }
  });

  reader = connect(file);
  assert.equal(reader.prepare("PRAGMA journal_mode = WAL").get().journal_mode, "wal");
  reader.exec(SCHEMA);
  writer = connect(file);

  const writeUsers = createUsersRepository(writer);
  const writeVendors = createVendorManagementRepository(writer);
  const readVendors = createVendorManagementRepository(reader);
  const first = writeVendors.createProfile(addUser(writeUsers, "snapshot-first").id, PROFILE);
  const nextOwner = addUser(writeUsers, "snapshot-next");
  let inserted;

  reader.function("instr", (text, fragment) => {
    if (!inserted) inserted = writeVendors.createProfile(nextOwner.id, PROFILE);
    return text.indexOf(fragment) + 1;
  });

  const filters = { ...PAGE, search: "snapshot" };
  const during = readVendors.listForAdmin(filters);
  assert.ok(inserted);
  assert.equal(during.totalItems, 1);
  assert.deepEqual(during.rows.map(row => row.id), [first.id]);

  const after = readVendors.listForAdmin(filters);
  assert.equal(after.totalItems, 2);
  assert.deepEqual(after.rows.map(row => row.id), [inserted.id, first.id]);
});

test("service transaction rolls back creation, profile and approval writes on audit failure", (t) => {
  const { db, users, vendors } = setup(t);
  const logs = createActivityLogsRepository(db);
  const transaction = createTransactionRunner(db);
  const owner = addUser(users, "rollback-owner");
  const newOwner = addUser(users, "rollback-new-owner");
  const approver = addUser(users, "rollback-admin", { role: "ADMIN" });
  const before = vendors.createProfile(owner.id, PROFILE);
  let created;
  let updated;
  let verified;

  assert.throws(() => transaction(() => {
    created = vendors.createProfile(newOwner.id, PROFILE);
    updated = vendors.updateProfile(before.id, { description: "Rollback fixture" });
    verified = vendors.updateVerification(before.id, {
      expectedStatus: "PENDING", verificationStatus: "VERIFIED",
      verifiedBy: approver.id, verifiedAt: STAMP,
    });
    logs.createActivityLog({
      actorId: 999, targetUserId: owner.id, action: "VENDOR_PROFILE_UPDATED", result: "SUCCESS",
    });
  }), /FOREIGN KEY constraint failed/);

  assert.ok(created.id > 0);
  assert.equal(updated, 1);
  assert.equal(verified, 1);
  assert.equal(vendors.findByOwnerId(newOwner.id), null);
  assert.deepEqual(vendors.findById(before.id), before);
  assert.equal(db.prepare("SELECT COUNT(*) AS total FROM activity_logs").get().total, 0);
});
