import {
  useState,
  useEffect,
  useCallback,
  useRef,
} from "react";

import {
  ACCOUNT_ACTION,
} from "../domain/userManagementRules.js";

const DEFAULT_QUERY = Object.freeze({
  search: "",
  role: "ALL",
  accountStatus: "ALL",
  sort: "NAME_ASC",
  page: 1,
  pageSize: 10,
});

const EMPTY_PAGINATION = Object.freeze({
  total: 0,
  page: 1,
  pageSize: 10,
  totalPages: 1,
  from: 0,
  to: 0,
});

function normalizeError(error) {
  return {
    code: error?.code || "UNKNOWN_ERROR",
    message:
      error?.message ||
      "Unable to complete the request.",
    fields: error?.fields || {},
  };
}

export function useUserManagement(dataSource) {
  const [query, setQuery] = useState({
    ...DEFAULT_QUERY,
  });

  const [revision, setRevision] = useState(0);

  const [directory, setDirectory] =
    useState(null);

  const [directoryFailure, setDirectoryFailure] =
    useState(null);

  const [selectedUserId, setSelectedUserId] =
    useState(null);

  const [detail, setDetail] =
    useState(null);

  const [detailFailure, setDetailFailure] =
    useState(null);

  const [mutationPending, setMutationPending] =
    useState(false);

  const [mutationError, setMutationError] =
    useState(null);

  const [mutationSuccess, setMutationSuccess] =
    useState(null);

  const mutationLock = useRef(false);
  const generation = useRef(0);

  const refresh = useCallback(() => {
    setRevision(value => value + 1);
  }, []);

  const clearMutationFeedback =
    useCallback(() => {
      setMutationError(null);
      setMutationSuccess(null);
    }, []);

  // Reset session-specific state when the source changes.

  useEffect(() => {
    generation.current += 1;
    mutationLock.current = false;

    setDirectory(null);
    setDirectoryFailure(null);
    setSelectedUserId(null);
    setDetail(null);
    setDetailFailure(null);
    setMutationPending(false);
    setMutationError(null);
    setMutationSuccess(null);

    return () => {
      generation.current += 1;
    };
  }, [dataSource]);

  // Refresh when another adapter changes shared data.

  useEffect(() => {
    if (!dataSource) return;

    if (
      typeof dataSource.subscribe !== "function"
    ) {
      return;
    }

    const unsubscribe =
      dataSource.subscribe(refresh);

    return unsubscribe;
  }, [dataSource, refresh]);

  // Directory and summary request.

  useEffect(() => {
    if (!dataSource) return;

    let cancelled = false;

    async function loadDirectory() {
      try {
        const before =
          dataSource.getRevision();

        const [summary, result] =
          await Promise.all([
            dataSource.getUserSummary(),
            dataSource.listUsers(query),
          ]);

        if (cancelled) return;

        if (
          before !== dataSource.getRevision()
        ) {
          refresh();
          return;
        }

        setDirectory({
          source: dataSource,
          query,
          revision,
          summary,
          users: result.items,
          pagination: result.pagination,
        });

        setDirectoryFailure(null);

      } catch (error) {
        if (cancelled) return;

        setDirectoryFailure({
          source: dataSource,
          query,
          revision,
          error: normalizeError(error),
        });
      }
    }

    loadDirectory();

    return () => {
      cancelled = true;
    };
  }, [
    dataSource,
    query,
    revision,
    refresh,
  ]);

  // Selected user and audit history request.

  useEffect(() => {
    if (!dataSource || !selectedUserId) {
      return;
    }

    let cancelled = false;

    async function loadDetail() {
      try {
        const before =
          dataSource.getRevision();

        const [result, history] =
          await Promise.all([
            dataSource.getUserDetail(
              selectedUserId
            ),

            dataSource.getUserAuditHistory(
              selectedUserId
            ),
          ]);

        if (cancelled) return;

        if (
          before !== dataSource.getRevision()
        ) {
          refresh();
          return;
        }

        setDetail({
          source: dataSource,
          userId: selectedUserId,
          revision,
          user: result.user,
          permissions: result.permissions,
          availableActions:
            result.availableActions,
          history,
        });

        setDetailFailure(null);

      } catch (error) {
        if (cancelled) return;

        setDetailFailure({
          source: dataSource,
          userId: selectedUserId,
          revision,
          error: normalizeError(error),
        });
      }
    }

    loadDetail();

    return () => {
      cancelled = true;
    };
  }, [
    dataSource,
    selectedUserId,
    revision,
    refresh,
  ]);

  const currentDirectory =
    directory?.source === dataSource &&
    directory?.query === query &&
    directory?.revision === revision
      ? directory
      : null;

  const error =
    directoryFailure?.source === dataSource &&
    directoryFailure?.query === query &&
    directoryFailure?.revision === revision
      ? directoryFailure.error
      : !dataSource
        ? {
            code: "DATA_SOURCE_REQUIRED",
            message: "User data source is unavailable.",
            fields: {},
          }
        : null;

  const loading =
    Boolean(
      dataSource &&
      !currentDirectory &&
      !error
    );

  const currentDetail =
    detail?.source === dataSource &&
    detail?.userId === selectedUserId &&
    detail?.revision === revision
      ? detail
      : null;

  const detailError =
    detailFailure?.source === dataSource &&
    detailFailure?.userId === selectedUserId &&
    detailFailure?.revision === revision
      ? detailFailure.error
      : null;

  const detailLoading =
    Boolean(
      dataSource &&
      selectedUserId &&
      !currentDetail &&
      !detailError
    );

  // Keep same-source data available while refreshing.
  // Never expose a previous data source's records.

  const visibleDirectory =
    currentDirectory ||
    (
      directory?.source === dataSource &&
      !error
        ? directory
        : null
    );

  const visibleDetail =
    currentDetail ||
    (
      detail?.source === dataSource &&
      detail?.userId === selectedUserId &&
      !detailError
        ? detail
        : null
    );

  const setSearch = useCallback(search => {
    setQuery(previous => ({
      ...previous,
      search,
      page: 1,
    }));
  }, []);

  const setRoleFilter = useCallback(role => {
    setQuery(previous => ({
      ...previous,
      role,
      page: 1,
    }));
  }, []);

  const setStatusFilter =
    useCallback(accountStatus => {
      setQuery(previous => ({
        ...previous,
        accountStatus,
        page: 1,
      }));
    }, []);

  const setSort = useCallback(sort => {
    setQuery(previous => ({
      ...previous,
      sort,
      page: 1,
    }));
  }, []);

  const setPage = useCallback(page => {
    setQuery(previous => ({
      ...previous,
      page,
    }));
  }, []);

  const setPageSize =
    useCallback(pageSize => {
      setQuery(previous => ({
        ...previous,
        pageSize,
        page: 1,
      }));
    }, []);

  const resetFilters = useCallback(() => {
    setQuery({
      ...DEFAULT_QUERY,
    });
  }, []);

  const openUser = useCallback(userId => {
    if (mutationLock.current) return false;

    clearMutationFeedback();

    setDetail(null);
    setDetailFailure(null);
    setSelectedUserId(userId);

    refresh();

    return true;

  }, [clearMutationFeedback, refresh]);

  const closeUser = useCallback(() => {
    if (mutationLock.current) return false;

    setSelectedUserId(null);
    setDetail(null);
    setDetailFailure(null);

    clearMutationFeedback();

    return true;

  }, [clearMutationFeedback]);

  async function performAction(
    action,
    options = {}
  ) {
    if (mutationLock.current) {
      return {
        ok: false,
        error: {
          code: "MUTATION_PENDING",
          message: "An account action is in progress.",
          fields: {},
        },
      };
    }

    if (
      !dataSource ||
      !selectedUserId ||
      !currentDetail ||
      detailLoading ||
      detailError
    ) {
      const failure = {
        code: "DETAIL_NOT_READY",
        message: "Review the latest account data first.",
        fields: {},
      };

      setMutationError(failure);

      return {
        ok: false,
        error: failure,
      };
    }

    const {
      expectedVersion,
      reason = "",
    } = options;

    // Require the version captured when the
    // confirmation dialog was opened.

    if (
      !Number.isSafeInteger(expectedVersion) ||
      expectedVersion < 0 ||
      expectedVersion !==
        currentDetail.user.version
    ) {
      const failure = {
        code: "STATUS_CONFLICT",
        message: "Account data changed. Review again.",
        fields: {},
      };

      setMutationError(failure);
      refresh();

      return {
        ok: false,
        error: failure,
      };
    }

    const isSuspend =
      action === ACCOUNT_ACTION.SUSPEND;

    const isReactivate =
      action === ACCOUNT_ACTION.REACTIVATE;

    if (
      (!isSuspend && !isReactivate) ||
      !currentDetail.availableActions
        .includes(action)
    ) {
      const failure = {
        code: "ACTION_NOT_ALLOWED",
        message: "This account action is unavailable.",
        fields: {},
      };

      setMutationError(failure);

      return {
        ok: false,
        error: failure,
      };
    }

    const requestGeneration =
      generation.current;

    mutationLock.current = true;

    setMutationPending(true);
    setMutationError(null);
    setMutationSuccess(null);

    try {
      const method = isSuspend
        ? "suspendUser"
        : "reactivateUser";

      const result =
        await dataSource[method](
          selectedUserId,
          {
            expectedVersion,
            reason,
          }
        );

      if (
        requestGeneration !==
        generation.current
      ) {
        return {
          ok: false,
          obsolete: true,
        };
      }

      setMutationSuccess({
        action,
        userId: result.user.id,
        userName: result.user.name,

        message: isSuspend
          ? "Account suspended in DEMO mode."
          : "Account reactivated in DEMO mode.",
      });

      // Reload authoritative repository data
      // instead of applying an optimistic update.

      refresh();

      return {
        ok: true,
        result,
      };

    } catch (error) {
      const failure =
        normalizeError(error);

      if (
        requestGeneration !==
        generation.current
      ) {
        return {
          ok: false,
          obsolete: true,
        };
      }

      setMutationError(failure);

      if (
        failure.code === "STATUS_CONFLICT" ||
        failure.code === "FORBIDDEN" ||
        failure.code === "USER_NOT_FOUND"
      ) {
        refresh();
      }

      return {
        ok: false,
        error: failure,
      };

    } finally {
      if (
        requestGeneration ===
        generation.current
      ) {
        mutationLock.current = false;
        setMutationPending(false);
      }
    }
  }

  function suspendUser(options) {
    return performAction(
      ACCOUNT_ACTION.SUSPEND,
      options
    );
  }

  function reactivateUser(options) {
    return performAction(
      ACCOUNT_ACTION.REACTIVATE,
      options
    );
  }

  return {
    query,

    summary:
      visibleDirectory?.summary ?? null,

    users:
      visibleDirectory?.users ?? [],

    pagination:
      visibleDirectory?.pagination ?? {
        ...EMPTY_PAGINATION,
        pageSize: query.pageSize,
      },

    loading,
    error,

    isEmpty:
      Boolean(
        !loading &&
        !error &&
        currentDirectory &&
        currentDirectory.users.length === 0
      ),

    setSearch,
    setRoleFilter,
    setStatusFilter,
    setSort,
    setPage,
    setPageSize,
    resetFilters,

    selectedUserId,

    selectedUser:
      visibleDetail?.user ?? null,

    permissions:
      visibleDetail?.permissions ?? null,

    availableActions:
      currentDetail?.availableActions ?? [],

    history:
      visibleDetail?.history ?? [],

    detailLoading,
    detailError,

    openUser,
    closeUser,

    suspendUser,
    reactivateUser,

    mutationPending,
    mutationError,
    mutationSuccess,
    clearMutationFeedback,

    refresh,
    retry: refresh,

    dataMode: dataSource?.mode ?? null,
    isMock: dataSource?.mode === "MOCK",
  };
}
