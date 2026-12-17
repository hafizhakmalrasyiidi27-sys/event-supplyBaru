/**
 * Event Supply - Vendor Verification React Hook
 * Feature: A02
 *
 * Manages UI state using an explicitly injected data source.
 * Does not create authentication sessions or API endpoints.
 */

import {
  useState,
  useEffect,
  useCallback,
  useRef,
} from "react";

import {
  getAvailableVerificationActions,
} from "../domain/vendorVerificationRules.js";

const INITIAL_QUERY = Object.freeze({
  search: "",
  verificationStatus: "ALL",
  accountStatus: "ALL",
  page: 1,
  pageSize: 10,
});

const ACTION_METHODS = Object.freeze({
  APPROVE: "approveVendor",
  REJECT: "rejectVendor",
  SUSPEND: "suspendVendor",
  REINSTATE: "reinstateVendor",
});

function normalizeError(error) {
  return {
    code: error?.code ?? "UNKNOWN_ERROR",
    message:
      error?.message ??
      "Unable to complete the request.",
  };
}

export function useVendorVerification(dataSource) {
  const [query, setQuery] = useState({
    ...INITIAL_QUERY,
  });

  const [items, setItems] = useState([]);
  const [summary, setSummary] = useState(null);

  const [pagination, setPagination] = useState({
    page: 1,
    pageSize: 10,
    totalItems: 0,
    totalPages: 0,
  });

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [revision, setRevision] = useState(0);

  const [selectedVendorId, setSelectedVendorId] =
    useState(null);

  const [selectedVendor, setSelectedVendor] =
    useState(null);

  const [detailLoading, setDetailLoading] =
    useState(false);

  const [detailError, setDetailError] =
    useState(null);

  const [auditHistory, setAuditHistory] =
    useState([]);

  const [mutationPending, setMutationPending] =
    useState(false);

  const [mutationError, setMutationError] =
    useState(null);

  const [mutationSuccess, setMutationSuccess] =
    useState(null);

  const mutationLock = useRef(false);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;

    return () => {
      mounted.current = false;
    };
  }, []);

  const refresh = useCallback(() => {
    setRevision(previous => previous + 1);
  }, []);

  // Synchronize with changes made through Vendor Center.

  useEffect(() => {
    if (
      typeof dataSource?.subscribe !== "function"
    ) {
      return;
    }

    const unsubscribe =
      dataSource.subscribe(() => {
        setDetailLoading(true);
        refresh();
      });

    return unsubscribe;
  }, [dataSource, refresh]);

  // Load list and summary.
  // Ignore responses from outdated requests.

  useEffect(() => {
    let cancelled = false;

    async function loadData() {
      setLoading(true);
      setError(null);

      try {
        const [listResult, summaryResult] =
          await Promise.all([
            dataSource.listVendors(query),
            dataSource.getVerificationSummary(),
          ]);

        if (cancelled) return;

        setItems(listResult.items);
        setPagination(listResult.pagination);
        setSummary(summaryResult);
      } catch (requestError) {
        if (cancelled) return;

        setItems([]);
        setSummary(null);
        setError(normalizeError(requestError));
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    loadData();

    return () => {
      cancelled = true;
    };
  }, [dataSource, query, revision]);

  // Load selected vendor and simulated audit history.

  useEffect(() => {
    let cancelled = false;

    if (!selectedVendorId) {
      setSelectedVendor(null);
      setAuditHistory([]);
      setDetailError(null);
      setDetailLoading(false);
      return;
    }

    async function loadDetail() {
      setDetailLoading(true);
      setDetailError(null);

      try {
        const [vendor, history] =
          await Promise.all([
            dataSource.getVendorDetail(
              selectedVendorId
            ),
            dataSource.getAuditHistory(
              selectedVendorId
            ),
          ]);

        if (cancelled) return;

        setSelectedVendor(vendor);
        setAuditHistory(history);
      } catch (requestError) {
        if (cancelled) return;

        setSelectedVendor(null);
        setAuditHistory([]);
        setDetailError(
          normalizeError(requestError)
        );
      } finally {
        if (!cancelled) {
          setDetailLoading(false);
        }
      }
    }

    loadDetail();

    return () => {
      cancelled = true;
    };
  }, [
    dataSource,
    selectedVendorId,
    revision,
  ]);

  const setSearch = useCallback(search => {
    setQuery(previous => ({
      ...previous,
      search: String(search ?? ""),
      page: 1,
    }));
  }, []);

  const setVerificationStatus =
    useCallback(verificationStatus => {
      setQuery(previous => ({
        ...previous,
        verificationStatus,
        page: 1,
      }));
    }, []);

  const setAccountStatus =
    useCallback(accountStatus => {
      setQuery(previous => ({
        ...previous,
        accountStatus,
        page: 1,
      }));
    }, []);

  const setPage = useCallback(page => {
    if (
      !Number.isSafeInteger(page) ||
      page < 1
    ) {
      return;
    }

    setQuery(previous => ({
      ...previous,
      page,
    }));
  }, []);

  const setPageSize = useCallback(pageSize => {
    if (
      !Number.isSafeInteger(pageSize) ||
      pageSize < 1 ||
      pageSize > 100
    ) {
      return;
    }

    setQuery(previous => ({
      ...previous,
      pageSize,
      page: 1,
    }));
  }, []);

  const resetFilters = useCallback(() => {
    setQuery(previous => ({
      ...INITIAL_QUERY,
      pageSize: previous.pageSize,
    }));
  }, []);

  const clearMutationFeedback =
    useCallback(() => {
      setMutationError(null);
      setMutationSuccess(null);
    }, []);

  const openVendor = useCallback(vendorId => {
    if (
      mutationLock.current ||
      typeof vendorId !== "string" ||
      !vendorId.trim()
    ) {
      return;
    }

    setSelectedVendor(null);
    setAuditHistory([]);
    setDetailError(null);
    setDetailLoading(true);
    setSelectedVendorId(vendorId);
    clearMutationFeedback();

    // Also supports reopening the same vendor.
    refresh();
  }, [clearMutationFeedback, refresh]);

  const closeVendor = useCallback(() => {
    if (mutationLock.current) return;

    setSelectedVendorId(null);
    setSelectedVendor(null);
    setAuditHistory([]);
    setDetailError(null);
    setDetailLoading(false);

    clearMutationFeedback();
  }, [clearMutationFeedback]);

  const availableActions =
    selectedVendor &&
    !detailLoading &&
    !detailError
      ? getAvailableVerificationActions(
          selectedVendor.verificationStatus
        )
      : [];

  const performAction = useCallback(
    async (action, options = {}) => {
      if (mutationLock.current) {
        return {
          ok: false,
          code: "MUTATION_PENDING",
        };
      }

      if (
        !selectedVendor ||
        selectedVendor.id !== selectedVendorId ||
        detailLoading ||
        detailError
      ) {
        const validationError = {
          code: "VENDOR_NOT_READY",
          message:
            "Select and review a vendor first.",
        };

        setMutationError(validationError);
        setMutationSuccess(null);

        return {
          ok: false,
          ...validationError,
        };
      }

      if (
        !Object.hasOwn(ACTION_METHODS, action)
      ) {
        const validationError = {
          code: "INVALID_ACTION",
          message:
            "Unsupported verification action.",
        };

        setMutationError(validationError);
        setMutationSuccess(null);

        return {
          ok: false,
          ...validationError,
        };
      }

      const method = ACTION_METHODS[action];

      mutationLock.current = true;
      setMutationPending(true);
      setMutationError(null);
      setMutationSuccess(null);

      try {
        const result = await dataSource[method](
          selectedVendor.id,
          {
            ...options,

            // Preserve the snapshot reviewed by the administrator.
            expectedStatus:
              selectedVendor.verificationStatus,

            expectedVendor:
              options.expectedVendor ??
              structuredClone(selectedVendor),
          }
        );

        if (mounted.current) {
          setDetailLoading(true);

          setMutationSuccess({
            action,
            vendorId: result.vendor.id,
            nextStatus:
              result.vendor.verificationStatus,
            message:
              "Vendor verification updated successfully.",
          });

          // Re-fetch list, summary, detail and audit.
          refresh();
        }

        return {
          ok: true,
          ...result,
        };
      } catch (requestError) {
        const normalized =
          normalizeError(requestError);

        if (mounted.current) {
          setMutationError(normalized);

          if (
            normalized.code === "STATUS_CONFLICT"
          ) {
            setDetailLoading(true);
            refresh();
          }
        }

        return {
          ok: false,
          ...normalized,
        };
      } finally {
        mutationLock.current = false;

        if (mounted.current) {
          setMutationPending(false);
        }
      }
    },
    [
      dataSource,
      selectedVendor,
      selectedVendorId,
      detailLoading,
      detailError,
      refresh,
    ]
  );

  return {
    dataMode: dataSource.mode,
    isMock: dataSource.mode === "MOCK",

    query,
    items,
    summary,
    pagination,

    loading,
    error,

    isEmpty:
      !loading &&
      !error &&
      items.length === 0,

    selectedVendorId,
    selectedVendor,
    detailLoading,
    detailError,
    auditHistory,
    availableActions,

    mutationPending,
    mutationError,
    mutationSuccess,

    setSearch,
    setVerificationStatus,
    setAccountStatus,
    setPage,
    setPageSize,
    resetFilters,

    openVendor,
    closeVendor,
    performAction,
    clearMutationFeedback,

    refresh,
    retry: refresh,
  };
}
