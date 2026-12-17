import {
  ACCOUNT_ACTION,
  USER_ROLE,
  ACCOUNT_STATUS,
  validateAdminActor,
  validateAccountAction,
  getUserManagementPermissions,
  getAvailableAccountActions,
} from "../domain/userManagementRules.js";

const VALID_ROLES = new Set([
  "ALL",
  ...Object.values(USER_ROLE),
]);

const VALID_STATUSES = new Set([
  "ALL",
  ...Object.values(ACCOUNT_STATUS),
]);

const VALID_SORTS = new Set([
  "NAME_ASC",
  "NAME_DESC",
  "NEWEST",
  "OLDEST",
  "LAST_LOGIN",
]);

const VALID_PAGE_SIZES = new Set([
  5, 10, 20, 50,
]);

export class MockUserManagementError extends Error {
  constructor(code, message, fields = {}) {
    super(message);
    this.name = "MockUserManagementError";
    this.code = code;
    this.fields = fields;
  }
}

function fail(code, message, fields = {}) {
  throw new MockUserManagementError(
    code,
    message,
    fields
  );
}

function validateRepository(repository) {
  const methods = [
    "listUsers",
    "getUser",
    "getAuditHistory",
    "getRevision",
    "subscribe",
    "commitAccountStatus",
  ];

  if (
    !repository ||
    repository.mode !== "MOCK" ||
    methods.some(
      method =>
        typeof repository[method] !== "function"
    )
  ) {
    fail(
      "INVALID_REPOSITORY",
      "An explicit MOCK user repository is required."
    );
  }
}

function normalizeQuery(input = {}) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input)
  ) {
    fail(
      "INVALID_QUERY",
      "Invalid directory query."
    );
  }

  const {
    search = "",
    role = "ALL",
    accountStatus = "ALL",
    sort = "NAME_ASC",
    page = 1,
    pageSize = 10,
  } = input;

  if (
    typeof search !== "string" ||
    search.length > 200 ||
    search.includes("\u0000")
  ) {
    fail(
      "INVALID_QUERY",
      "Invalid search value."
    );
  }

  if (!VALID_ROLES.has(role)) {
    fail(
      "INVALID_FILTER",
      "Unknown role filter."
    );
  }

  if (!VALID_STATUSES.has(accountStatus)) {
    fail(
      "INVALID_FILTER",
      "Unknown account status filter."
    );
  }

  if (!VALID_SORTS.has(sort)) {
    fail(
      "INVALID_SORT",
      "Unknown sorting option."
    );
  }

  if (
    !Number.isSafeInteger(page) ||
    page < 1
  ) {
    fail(
      "INVALID_PAGE",
      "Page must be a positive integer."
    );
  }

  if (!VALID_PAGE_SIZES.has(pageSize)) {
    fail(
      "INVALID_PAGE_SIZE",
      "Unsupported page size."
    );
  }

  return {
    search: search.trim().toLowerCase(),
    role,
    accountStatus,
    sort,
    page,
    pageSize,
  };
}

function compareText(first, second) {
  return first.localeCompare(
    second,
    "id-ID",
    { sensitivity: "base" }
  );
}

function compareDates(first, second, descending) {
  if (!first && !second) return 0;
  if (!first) return 1;
  if (!second) return -1;

  const difference =
    Date.parse(first) - Date.parse(second);

  return descending
    ? -difference
    : difference;
}

function sortUsers(users, sort) {
  return [...users].sort((first, second) => {
    let result = 0;

    switch (sort) {
      case "NAME_DESC":
        result = compareText(
          second.name,
          first.name
        );
        break;

      case "NEWEST":
        result = compareDates(
          first.createdAt,
          second.createdAt,
          true
        );
        break;

      case "OLDEST":
        result = compareDates(
          first.createdAt,
          second.createdAt,
          false
        );
        break;

      case "LAST_LOGIN":
        result = compareDates(
          first.lastLoginAt,
          second.lastLoginAt,
          true
        );
        break;

      default:
        result = compareText(
          first.name,
          second.name
        );
    }

    return result ||
      first.id.localeCompare(second.id);
  });
}

function projectUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    accountStatus: user.accountStatus,
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt,
    updatedAt: user.updatedAt,
    version: user.version,
    isMock: true,
  };
}

export function createMockUserManagementAdapter({
  actor,
  repository,
  latencyMs = 150,
} = {}) {
  validateRepository(repository);

  if (
    !Number.isSafeInteger(latencyMs) ||
    latencyMs < 0 ||
    latencyMs > 10000
  ) {
    fail(
      "INVALID_LATENCY",
      "Invalid mock response latency."
    );
  }

  const actorValidation =
    validateAdminActor(actor);

  if (!actorValidation.ok) {
    fail(
      actorValidation.code,
      actorValidation.message
    );
  }

  const actorId = actor.id;

  function requireAdmin() {
    const currentActor =
      repository.getUser(actorId);

    const result =
      validateAdminActor(currentActor);

    if (!result.ok) {
      fail(
        result.code,
        result.message
      );
    }

    return currentActor;
  }

  requireAdmin();

  async function wait() {
    if (latencyMs > 0) {
      await new Promise(resolve =>
        setTimeout(resolve, latencyMs)
      );
    }
  }

  function findUser(userId) {
    const user =
      repository.getUser(userId);

    if (!user) {
      fail(
        "USER_NOT_FOUND",
        "User account was not found."
      );
    }

    return user;
  }

  async function getUserSummary() {
    await wait();

    requireAdmin();

    const users =
      repository.listUsers();

    return {
      total: users.length,

      active: users.filter(
        user => user.accountStatus === "ACTIVE"
      ).length,

      suspended: users.filter(
        user => user.accountStatus === "SUSPENDED"
      ).length,

      students: users.filter(
        user => user.role === "STUDENT"
      ).length,

      vendors: users.filter(
        user => user.role === "VENDOR"
      ).length,

      admins: users.filter(
        user => user.role === "ADMIN"
      ).length,

      dataMode: "MOCK",
      isMock: true,
    };
  }

  async function listUsers(input = {}) {
    const query = normalizeQuery(input);

    await wait();

    requireAdmin();

    const filtered =
      repository.listUsers().filter(user => {
        const matchesSearch =
          !query.search ||
          [
            user.id,
            user.name,
            user.email,
          ].some(value =>
            value.toLowerCase()
              .includes(query.search)
          );

        const matchesRole =
          query.role === "ALL" ||
          user.role === query.role;

        const matchesStatus =
          query.accountStatus === "ALL" ||
          user.accountStatus === query.accountStatus;

        return (
          matchesSearch &&
          matchesRole &&
          matchesStatus
        );
      });

    const sorted =
      sortUsers(filtered, query.sort);

    const total = sorted.length;

    const totalPages = Math.max(
      1,
      Math.ceil(total / query.pageSize)
    );

    const page = Math.min(
      query.page,
      totalPages
    );

    const start =
      (page - 1) * query.pageSize;

    const items = sorted
      .slice(start, start + query.pageSize)
      .map(projectUser);

    return {
      items,
      pagination: {
        total,
        page,
        pageSize: query.pageSize,
        totalPages,
        from: total ? start + 1 : 0,
        to: start + items.length,
      },
      dataMode: "MOCK",
      isMock: true,
    };
  }

  async function getUserDetail(userId) {
    await wait();

    const currentActor =
      requireAdmin();

    const user =
      findUser(userId);

    return {
      user: projectUser(user),

      permissions:
        getUserManagementPermissions({
          actor: currentActor,
          user,
        }),

      availableActions:
        getAvailableAccountActions({
          actor: currentActor,
          user,
        }),

      dataMode: "MOCK",
      isMock: true,
    };
  }

  async function getUserAuditHistory(userId) {
    await wait();

    requireAdmin();
    findUser(userId);

    return repository
      .getAuditHistory(userId)
      .map(event => ({
        id: event.id,
        userId: event.userId,
        actorId: event.actorId,
        actorName: event.actorName,
        actorRole: event.actorRole,
        action: event.action,
        previousStatus: event.previousStatus,
        nextStatus: event.nextStatus,
        reason: event.reason,
        timestamp: event.timestamp,
        result: event.result,
        isMock: true,
      }));
  }

  async function performAction(
    userId,
    action,
    options = {}
  ) {
    if (
      !options ||
      typeof options !== "object" ||
      Array.isArray(options)
    ) {
      fail(
        "INVALID_OPTIONS",
        "Invalid action options."
      );
    }

    const {
      expectedVersion,
      reason = "",
    } = options;

    await wait();

    const currentActor =
      requireAdmin();

    const user =
      findUser(userId);

    const validation =
      validateAccountAction({
        actor: currentActor,
        user,
        action,
        expectedVersion,
        reason,
      });

    if (!validation.ok) {
      fail(
        validation.code,
        validation.message,
        validation.fields
      );
    }

    try {
      const result =
        repository.commitAccountStatus({
          userId: validation.data.userId,
          actorId: validation.data.actorId,
          expectedVersion:
            validation.data.expectedVersion,
          nextStatus: validation.data.nextStatus,
          reason: validation.data.reason,
        });

      return {
        ...result,
        user: projectUser(result.user),

        permissions:
          getUserManagementPermissions({
            actor: currentActor,
            user: result.user,
          }),

        availableActions:
          getAvailableAccountActions({
            actor: currentActor,
            user: result.user,
          }),
      };

    } catch (error) {
      fail(
        error.code || "MOCK_MUTATION_FAILED",
        error.code
          ? error.message
          : "Unable to update account status."
      );
    }
  }

  function suspendUser(userId, options) {
    return performAction(
      userId,
      ACCOUNT_ACTION.SUSPEND,
      options
    );
  }

  function reactivateUser(userId, options) {
    return performAction(
      userId,
      ACCOUNT_ACTION.REACTIVATE,
      options
    );
  }

  function subscribe(listener) {
    requireAdmin();

    return repository.subscribe(change => {
      requireAdmin();
      listener(change);
    });
  }

  function getRevision() {
    requireAdmin();

    return repository.getRevision();
  }

  return Object.freeze({
    mode: "MOCK",
    getUserSummary,
    listUsers,
    getUserDetail,
    getUserAuditHistory,
    suspendUser,
    reactivateUser,
    subscribe,
    getRevision,
  });
}
