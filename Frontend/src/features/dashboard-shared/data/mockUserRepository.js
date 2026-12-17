
const VALID_ROLES = new Set([
  "ADMIN",
  "VENDOR",
  "STUDENT",
]);

const VALID_STATUSES = new Set([
  "ACTIVE",
  "SUSPENDED",
]);

export class MockUserRepositoryError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "MockUserRepositoryError";
    this.code = code;
  }
}

function fail(code, message) {
  throw new MockUserRepositoryError(code, message);
}

function requiredText(value, field) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.includes("\u0000")
  ) {
    fail("INVALID_USER", `Invalid user field: ${field}.`);
  }

  return value.trim();
}

function normalizeDate(value, field) {
  if (value === null || value === undefined) {
    return null;
  }

  if (typeof value !== "string") {
    fail("INVALID_USER", `Invalid date field: ${field}.`);
  }

  const parsed = new Date(value);

  if (Number.isNaN(parsed.getTime())) {
    fail("INVALID_USER", `Invalid date field: ${field}.`);
  }

  return parsed.toISOString();
}

function normalizeUser(user) {
  if (!user || typeof user !== "object") {
    fail("INVALID_USER", "Invalid user record.");
  }

  if (!VALID_ROLES.has(user.role)) {
    fail("INVALID_ROLE", "Unknown user role.");
  }

  if (!VALID_STATUSES.has(user.accountStatus)) {
    fail("INVALID_STATUS", "Unknown account status.");
  }

  const version = user.version ?? 0;

  if (!Number.isSafeInteger(version) || version < 0) {
    fail("INVALID_VERSION", "Invalid account version.");
  }

  return {
    id: requiredText(user.id, "id"),
    name: requiredText(user.name, "name"),
    email: requiredText(user.email, "email"),
    role: user.role,
    accountStatus: user.accountStatus,
    createdAt: normalizeDate(user.createdAt, "createdAt"),
    lastLoginAt: normalizeDate(user.lastLoginAt, "lastLoginAt"),
    updatedAt: normalizeDate(user.updatedAt, "updatedAt"),
    version,
    isMock: true,
  };
}

export function createMockUserRepository({
  initialUsers,
  now = () => new Date(),
} = {}) {
  if (!Array.isArray(initialUsers)) {
    fail("INVALID_DATASET", "An explicit user dataset is required.");
  }

  const records = new Map();
  const emailIndex = new Set();
  const auditHistory = [];
  const listeners = new Set();

  let revision = 0;

  for (const rawUser of initialUsers) {
    const user = normalizeUser(rawUser);
    const emailKey = user.email.toLowerCase();

    if (records.has(user.id)) {
      fail("DUPLICATE_USER_ID", "Duplicate user ID.");
    }

    if (emailIndex.has(emailKey)) {
      fail("DUPLICATE_EMAIL", "Duplicate user email.");
    }

    records.set(user.id, user);
    emailIndex.add(emailKey);
  }

  function listUsers() {
    return structuredClone(Array.from(records.values()));
  }

  function getUser(id) {
    const user = records.get(id);
    return user ? structuredClone(user) : null;
  }

  // Add a new MOCK identity without recreating the repository.
  function addUser(rawUser) {
    const user = normalizeUser(rawUser);
    const emailKey = user.email.toLowerCase();

    if (records.has(user.id)) {
      const existing = records.get(user.id);

      if (
        existing.email.toLowerCase() === emailKey &&
        existing.role === user.role
      ) {
        return structuredClone(existing);
      }

      fail("DUPLICATE_USER_ID", "Duplicate user ID.");
    }

    if (emailIndex.has(emailKey)) {
      fail("DUPLICATE_EMAIL", "Duplicate user email.");
    }

    records.set(user.id, user);
    emailIndex.add(emailKey);
    revision += 1;

    notify({
      userId: user.id,
      action: "ADD_MOCK_USER",
      revision,
    });

    return structuredClone(user);
  }

  function getAuditHistory(userId) {
    return structuredClone(
      auditHistory.filter(event => event.userId === userId)
    );
  }

  function getRevision() {
    return revision;
  }

  function subscribe(listener) {
    if (typeof listener !== "function") {
      fail("INVALID_LISTENER", "A listener function is required.");
    }

    listeners.add(listener);

    return () => {
      listeners.delete(listener);
    };
  }

  function notify(change) {
    for (const listener of [...listeners]) {
      try {
        listener(structuredClone(change));
      } catch {
        console.warn("DEMO user repository listener failed.");
      }
    }
  }

  function commitAccountStatus({
    userId,
    actorId,
    expectedVersion,
    nextStatus,
    reason = "",
  } = {}) {
    const actor = records.get(actorId);

    if (
      !actor ||
      actor.role !== "ADMIN" ||
      actor.accountStatus !== "ACTIVE"
    ) {
      fail("FORBIDDEN", "An active administrator is required.");
    }

    const current = records.get(userId);

    if (!current) {
      fail("USER_NOT_FOUND", "User account was not found.");
    }

    if (current.role === "ADMIN" || current.id === actorId) {
      fail("PROTECTED_ACCOUNT", "Administrator accounts are protected.");
    }

    if (!VALID_STATUSES.has(nextStatus)) {
      fail("INVALID_STATUS", "Unknown account status.");
    }

    if (
      !Number.isSafeInteger(expectedVersion) ||
      expectedVersion !== current.version
    ) {
      fail("STATUS_CONFLICT", "Account data changed. Review again.");
    }

    if (current.accountStatus === nextStatus) {
      fail("INVALID_TRANSITION", "Account already has this status.");
    }

    if (
      typeof reason !== "string" ||
      reason.includes("\u0000") ||
      reason.trim().length > 500
    ) {
      fail("INVALID_REASON", "Invalid account status reason.");
    }

    const normalizedReason = reason.trim();

    if (nextStatus === "SUSPENDED" && !normalizedReason) {
      fail("REASON_REQUIRED", "A suspension reason is required.");
    }

    if (!Number.isSafeInteger(current.version + 1)) {
      fail("INVALID_VERSION", "Account version limit reached.");
    }

    const timestamp = now().toISOString();

    const nextUser = {
      ...current,
      accountStatus: nextStatus,
      updatedAt: timestamp,
      version: current.version + 1,
    };

    const auditRecord = {
      id: `DEMO-USER-AUDIT-${revision + 1}`,
      userId,
      actorId,
      actorRole: actor.role,
      actorName: actor.name,
      action:
        nextStatus === "SUSPENDED"
          ? "SUSPEND_ACCOUNT"
          : "REACTIVATE_ACCOUNT",
      previousStatus: current.accountStatus,
      nextStatus,
      reason: normalizedReason || null,
      timestamp,
      result: "SUCCESS",
      isMock: true,
    };

    const result = structuredClone({
      user: nextUser,
      auditRecord,
      dataMode: "MOCK",
      isMock: true,
    });

    records.set(userId, nextUser);
    auditHistory.push(auditRecord);
    revision += 1;

    notify({
      userId,
      action: auditRecord.action,
      revision,
      previousStatus: current.accountStatus,
      nextStatus,
    });

    return result;
  }

  return Object.freeze({
    mode: "MOCK",
    listUsers,
    getUser,
    addUser,
    getAuditHistory,
    getRevision,
    subscribe,
    commitAccountStatus,
  });
}
