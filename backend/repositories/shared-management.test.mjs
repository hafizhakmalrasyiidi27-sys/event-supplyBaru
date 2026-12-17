import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { createTransactionRunner } from "../database/transaction.mjs";
import { createUsersRepository } from "./users.mjs";
import { createSessionsRepository } from "./sessions.mjs";
import { createActivityLogsRepository } from "./activity-logs.mjs";

const schemaSql = readFileSync(new URL("../database/schema.sql", import.meta.url), "utf8");
const CREATED_AT = "2026-12-16T00:00:00Z";
const EXPIRES_AT = "2026-12-15T00:00:00Z";
const CHANGED_AT = "2026-12-16T10:30:00.123Z";
const FILTERS = { limit: 20, offset: 0 };

function setup(t) {
  const db = new DatabaseSync(":memory:", { enableForeignKeyConstraints: true });
  t.after(() => db.close());
  db.exec(schemaSql);
  return {
    db,
    users: createUsersRepository(db),
    sessions: createSessionsRepository(db),
    logs: createActivityLogsRepository(db),
  };
}

function addUser(users, label, fields = {}) {
  return users.createUser({
    name: `Fixture ${label}`,
    email: `${label}@example.invalid`,
    role: "STUDENT",
    passwordHash: "fictional-hash-marker",
    ...fields,
  });
}

function hash(label) {
  return createHash("sha256").update(label).digest("hex");
}

function addSession(sessions, userId, label, purpose = "LOGIN") {
  return sessions.createSession({
    userId, purpose, tokenHash: hash(label), expiresAt: EXPIRES_AT,
  });
}

test("admin list projects allowed fields and paginates by descending ID", (t) => {
  const { db, users } = setup(t);
  const first = addUser(users, "first");
  const second = addUser(users, "second", { phone: "+12025550123" });
  const third = addUser(users, "third", { role: "ADMIN" });
  db.prepare("UPDATE users SET created_at = ? WHERE user_id = ?").run(CREATED_AT, second.id);
  users.updateLastLogin(second.id, CHANGED_AT);

  assert.deepEqual(users.listUsersForAdmin({ offset: 1, limit: 1 }), {
    totalItems: 3,
    rows: [{
      id: second.id, name: second.name, email: second.email, role: "STUDENT",
      accountStatus: "ACTIVE", createdAt: CREATED_AT, lastLoginAt: CHANGED_AT,
    }],
  });
  assert.deepEqual(
    users.listUsersForAdmin(FILTERS).rows.map(row => row.id),
    [third.id, second.id, first.id]
  );
});

test("name or email matches ASCII-insensitively and combines with both filters", (t) => {
  const { users } = setup(t);
  const byName = addUser(users, "name-match", { name: "MiXeD title", role: "VENDOR" });
  const byEmail = addUser(users, "mixed-mail", { name: "Another title", role: "VENDOR" });
  addUser(users, "mixed-student");
  const suspended = addUser(users, "mixed-suspended", { role: "VENDOR" });
  users.updateAccountStatus(suspended.id, "ACTIVE", "SUSPENDED");

  const result = users.listUsersForAdmin({
    ...FILTERS, search: "  MIXED  ", role: "VENDOR", accountStatus: "ACTIVE",
  });
  assert.equal(result.totalItems, 2);
  assert.deepEqual(result.rows.map(row => row.id), [byEmail.id, byName.id]);
});

test("search treats wildcard and SQL-shaped punctuation as literal text", (t) => {
  const { users } = setup(t);
  const literal = addUser(users, "literal", { name: "Fixture 50%_off \\ O'Neil -- note" });
  addUser(users, "plain", { name: "Fixture 50XXoff" });

  for (const search of ["%", "_", "\\", "50%_off", "O'Neil -- note"]) {
    const result = users.listUsersForAdmin({ ...FILTERS, search });
    assert.equal(result.totalItems, 1);
    assert.deepEqual(result.rows.map(row => row.id), [literal.id]);
  }
  assert.deepEqual(users.listUsersForAdmin({ ...FILTERS, search: "O'Neil -- other" }), {
    rows: [], totalItems: 0,
  });
});

test("search does not fold non-ASCII case", (t) => {
  const { users } = setup(t);
  const upper = addUser(users, "upper", { name: "ÉQUIPE" });
  const lower = addUser(users, "lower", { name: "équipe" });

  for (const [search, id] of [["Équipe", upper.id], ["éQUIPE", lower.id]]) {
    assert.deepEqual(users.listUsersForAdmin({ ...FILTERS, search }).rows.map(row => row.id), [id]);
  }
});

test("an empty page preserves total and no matches return zero", (t) => {
  const { users } = setup(t);
  addUser(users, "only");

  assert.deepEqual(users.listUsersForAdmin({ limit: 1, offset: 1 }), { rows: [], totalItems: 1 });
  assert.deepEqual(users.listUsersForAdmin({ ...FILTERS, role: "VENDOR" }), {
    rows: [], totalItems: 0,
  });
});

test("list rejects invalid filter values", (t) => {
  const { users } = setup(t);
  for (const bad of [
    null, [], {}, { ...FILTERS, limit: 101 }, { ...FILTERS, limit: "20" },
    { ...FILTERS, limit: 0 }, { ...FILTERS, offset: -1 }, { ...FILTERS, offset: 0.5 },
    { ...FILTERS, offset: Number.MAX_SAFE_INTEGER + 1 }, { ...FILTERS, search: ["a"] },
    { ...FILTERS, search: "\u0000" }, { ...FILTERS, search: "a".repeat(101) },
    { ...FILTERS, search: " " }, { ...FILTERS, role: "vendor" },
    { ...FILTERS, accountStatus: "UNKNOWN" },
  ]) {
    assert.throws(() => users.listUsersForAdmin(bad), TypeError);
  }
});

test("admin detail adds nullable phone and preserves the auth projection", (t) => {
  const { db, users } = setup(t);
  const user = addUser(users, "detail", { phone: "+12025550123" });
  const noPhone = addUser(users, "no-phone");
  db.prepare("UPDATE users SET created_at = ? WHERE user_id = ?").run(CREATED_AT, user.id);

  assert.deepEqual(users.findUserDetailForAdmin(user.id), {
    id: user.id, name: user.name, email: user.email, role: user.role,
    accountStatus: "ACTIVE", createdAt: CREATED_AT, lastLoginAt: null, phone: "+12025550123",
  });
  assert.equal(users.findUserDetailForAdmin(noPhone.id).phone, null);
  assert.equal(users.findUserByEmail(user.email).passwordHash, "fictional-hash-marker");
  assert.deepEqual(users.findUserById(user.id), user);

  for (const id of [999, 0, -1, 1.5, "1", null, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(users.findUserDetailForAdmin(id), null);
  }
});

test("account status update requires an allowed target and the expected status", (t) => {
  const { users } = setup(t);
  const admin = addUser(users, "admin", { role: "ADMIN" });
  const student = addUser(users, "student");
  const vendor = addUser(users, "vendor", { role: "VENDOR" });

  assert.equal(users.updateAccountStatus(admin.id, "ACTIVE", "SUSPENDED"), 0);
  assert.equal(users.updateAccountStatus(999, "ACTIVE", "SUSPENDED"), 0);

  for (const user of [student, vendor]) {
    assert.equal(users.updateAccountStatus(user.id, "SUSPENDED", "ACTIVE"), 0);
    assert.equal(users.updateAccountStatus(user.id, "ACTIVE", "ACTIVE"), 0);
    assert.equal(users.updateAccountStatus(user.id, "ACTIVE", "SUSPENDED"), 1);
    assert.equal(users.findUserById(user.id).statusAkun, "SUSPENDED");
    assert.equal(users.updateAccountStatus(user.id, "ACTIVE", "SUSPENDED"), 0);
    assert.equal(users.updateAccountStatus(user.id, "SUSPENDED", "ACTIVE"), 1);
    assert.equal(users.findUserDetailForAdmin(user.id).accountStatus, "ACTIVE");
  }
  assert.equal(users.findUserById(admin.id).statusAkun, "ACTIVE");
});

test("invalid account status input makes no update", (t) => {
  const { users } = setup(t);
  const { id } = addUser(users, "invalid-status");

  for (const args of [
    [0, "ACTIVE", "SUSPENDED"], ["1", "ACTIVE", "SUSPENDED"],
    [id, "active", "SUSPENDED"], [id, "ACTIVE", null],
  ]) {
    assert.throws(() => users.updateAccountStatus(...args), TypeError);
  }
  assert.equal(users.findUserById(id).statusAkun, "ACTIVE");
});

test("WAL keeps count and rows on one snapshot when a second connection commits", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "event-supply-cp02-"));
  const file = join(directory, "fixture.sqlite");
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

  reader = new DatabaseSync(file, { enableForeignKeyConstraints: true });
  assert.equal(reader.prepare("PRAGMA journal_mode = WAL").get().journal_mode, "wal");
  reader.exec(schemaSql);
  writer = new DatabaseSync(file, { enableForeignKeyConstraints: true });

  const readers = createUsersRepository(reader);
  const writers = createUsersRepository(writer);
  const first = addUser(writers, "snapshot-first");
  let inserted;

  // Commit on a second connection during the reader's scan.
  reader.function("instr", (text, fragment) => {
    if (!inserted) inserted = addUser(writers, "snapshot-later");
    return text.indexOf(fragment) + 1;
  });

  const query = { ...FILTERS, search: "snapshot" };
  const duringWrite = readers.listUsersForAdmin(query);

  assert.ok(inserted);
  assert.equal(duringWrite.totalItems, 1);
  assert.deepEqual(duringWrite.rows.map(row => row.id), [first.id]);
  const afterCommit = readers.listUsersForAdmin(query);
  assert.equal(afterCommit.totalItems, 2);
  assert.deepEqual(afterCommit.rows.map(row => row.id), [inserted.id, first.id]);
});

test("session lookup by ID returns current user and omits both hashes", (t) => {
  const { db, users, sessions } = setup(t);
  const user = addUser(users, "session-user");
  const loginId = addSession(sessions, user.id, "id-login");
  const resetId = addSession(sessions, user.id, "id-reset", "RESET");
  sessions.revokeSession(resetId, CHANGED_AT);
  users.updateAccountStatus(user.id, "ACTIVE", "SUSPENDED");
  db.prepare("UPDATE users SET role = ? WHERE user_id = ?").run("VENDOR", user.id);

  const expected = {
    sessionId: loginId, userId: user.id, purpose: "LOGIN", expiresAt: EXPIRES_AT, revokedAt: null,
    user: {
      id: user.id, name: user.name, email: user.email, role: "VENDOR", statusAkun: "SUSPENDED",
    },
  };
  assert.deepEqual(sessions.findSessionById(loginId), expected);
  assert.deepEqual(sessions.findSessionByTokenHash(hash("id-login")), expected);
  assert.deepEqual(sessions.findSessionById(resetId), {
    ...expected, sessionId: resetId, purpose: "RESET", revokedAt: CHANGED_AT,
  });
});

test("session lookup by ID returns null for missing and invalid IDs", (t) => {
  const { sessions } = setup(t);
  for (const id of [999, 0, -1, 1.5, "1", null, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(sessions.findSessionById(id), null);
  }
});

test("existing revoke-all covers expired LOGIN and RESET sessions", (t) => {
  const { users, sessions } = setup(t);
  const user = addUser(users, "expired");
  const other = addUser(users, "other-owner");
  const loginId = addSession(sessions, user.id, "expired-login");
  const resetId = addSession(sessions, user.id, "expired-reset", "RESET");
  const otherId = addSession(sessions, other.id, "other-login");

  assert.equal(sessions.revokeAllUserSessions(user.id, CHANGED_AT), 2);
  assert.equal(sessions.findSessionById(loginId).revokedAt, CHANGED_AT);
  assert.equal(sessions.findSessionById(resetId).revokedAt, CHANGED_AT);
  assert.equal(sessions.findSessionById(otherId).revokedAt, null);
  assert.equal(sessions.revokeAllUserSessions(user.id, CHANGED_AT), 0);
});

test("audit persists the approved management actions and rejects unknown values", (t) => {
  const { db, users, logs } = setup(t);
  const actor = addUser(users, "audit-admin", { role: "ADMIN" });
  const target = addUser(users, "audit-vendor", { role: "VENDOR" });
  const actions = [
    "VENDOR_PROFILE_CREATED",
    "VENDOR_PROFILE_UPDATED",
    "VENDOR_PROFILE_RESUBMITTED",
    "VENDOR_VERIFICATION_REVIEW_REQUIRED",
    "VENDOR_VERIFICATION_APPROVED",
    "VENDOR_VERIFICATION_REJECTED",
    "VENDOR_VERIFICATION_SUSPENDED",
    "VENDOR_VERIFICATION_REINSTATED",
    "USER_ACCOUNT_SUSPENDED",
    "USER_ACCOUNT_REACTIVATED",
  ];

  for (const action of actions) {
    for (const result of ["SUCCESS", "FAILED"]) {
      const id = logs.createActivityLog({ actorId: actor.id, targetUserId: target.id, action, result });
      const row = db.prepare(
        "SELECT actor_id, target_user_id, action, result FROM activity_logs WHERE log_id = ?"
      ).get(id);
      assert.deepEqual({ ...row }, { actor_id: actor.id, target_user_id: target.id, action, result });
    }
  }

  assert.throws(() => logs.createActivityLog({
    action: "USER_ACCOUNT_DELETED", result: "SUCCESS",
  }), TypeError);
  assert.throws(() => logs.createActivityLog({
    action: "USER_ACCOUNT_SUSPENDED", result: "PENDING",
  }), TypeError);
  assert.equal(db.prepare("SELECT COUNT(*) AS total FROM activity_logs").get().total, actions.length * 2);
});

test("a service-owned transaction rolls back status and revocations if audit fails", (t) => {
  const { db, users, sessions, logs } = setup(t);
  const target = addUser(users, "rollback");
  const sessionId = addSession(sessions, target.id, "rollback-session");
  const transaction = createTransactionRunner(db);
  let writesBeforeAudit;

  assert.throws(() => transaction(() => {
    writesBeforeAudit = [
      users.updateAccountStatus(target.id, "ACTIVE", "SUSPENDED"),
      sessions.revokeAllUserSessions(target.id, CHANGED_AT),
    ];
    logs.createActivityLog({
      actorId: 999, targetUserId: target.id, action: "USER_ACCOUNT_SUSPENDED", result: "SUCCESS",
    });
  }), /FOREIGN KEY constraint failed/);

  assert.deepEqual(writesBeforeAudit, [1, 1]);
  assert.equal(users.findUserDetailForAdmin(target.id).accountStatus, "ACTIVE");
  assert.equal(sessions.findSessionById(sessionId).revokedAt, null);
  assert.equal(db.prepare("SELECT COUNT(*) AS total FROM activity_logs").get().total, 0);
});
