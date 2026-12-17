/**
 * Event Supply - Vendor Profile React Hook
 * Feature: V02
 *
 * Handles profile state, mutations and repository
 * change notifications.
 *
 * Data source must be stable across renders.
 */

import {
  useState,
  useEffect,
  useCallback,
  useRef,
} from "react";

import {
  PROFILE_ACTION,
} from "../domain/vendorProfileRules.js";

const EMPTY_PERMISSIONS = Object.freeze({
  canView: false,
  canCreate: false,
  canEdit: false,
  canResubmit: false,
  canUpdateEvidence: false,
  businessEligible: false,
});

const ACTION_METHODS = Object.freeze({
  [PROFILE_ACTION.CREATE]: "createProfile",
  [PROFILE_ACTION.UPDATE]: "updateProfile",
  [PROFILE_ACTION.RESUBMIT]: "resubmitVerification",
  [PROFILE_ACTION.UPDATE_EVIDENCE]: "updateEvidence",
});

const SUCCESS_MESSAGES = Object.freeze({
  [PROFILE_ACTION.CREATE]:
    "Store profile created and submitted for verification.",

  [PROFILE_ACTION.UPDATE]:
    "Store profile updated successfully.",

  [PROFILE_ACTION.RESUBMIT]:
    "Verification evidence resubmitted successfully.",

  [PROFILE_ACTION.UPDATE_EVIDENCE]:
    "New evidence submitted for administrator review.",
});

function normalizeError(error) {
  return {
    code: error?.code ?? "UNKNOWN_ERROR",

    message:
      error?.message ??
      "Something went wrong. Please try again.",

    fields: error?.fields ?? {},
  };
}

export function useVendorProfile(dataSource) {
  const [snapshot, setSnapshot] = useState(null);
  const [revision, setRevision] = useState(0);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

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

  // Reset feedback when the data source changes.
  useEffect(() => {
    generation.current++;

    mutationLock.current = false;

    setSnapshot(null);
    setError(null);
    setLoading(true);
    setMutationPending(false);
    setMutationError(null);
    setMutationSuccess(null);

    return () => {
      generation.current++;
    };
  }, [dataSource]);

  // Listen for updates from the shared repository.
  useEffect(() => {
    if (
      typeof dataSource?.subscribe !== "function"
    ) {
      return;
    }

    const unsubscribe =
      dataSource.subscribe(refresh);

    return unsubscribe;
  }, [dataSource, refresh]);

  // Fetch profile and history together.
  useEffect(() => {
    let cancelled = false;

    async function loadProfile() {
      setLoading(true);
      setError(null);

      try {
        const beforeRevision =
          dataSource.getRevision?.();

        const [profile, history] =
          await Promise.all([
            dataSource.getProfile(),
            dataSource.getVerificationHistory(),
          ]);

        if (cancelled) return;

        const afterRevision =
          dataSource.getRevision?.();

        // Avoid displaying inconsistent data if
        // the repository changed during loading.
        if (
          beforeRevision !== undefined &&
          beforeRevision !== afterRevision
        ) {
          refresh();
          return;
        }

        setSnapshot({
          source: dataSource,
          profile,
          history,
        });

      } catch (loadError) {
        if (cancelled) return;

        setSnapshot(null);
        setError(normalizeError(loadError));

      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    loadProfile();

    return () => {
      cancelled = true;
    };
  }, [dataSource, revision, refresh]);

  const clearMutationFeedback = useCallback(() => {
    setMutationError(null);
    setMutationSuccess(null);
  }, []);

  const currentSnapshot =
    snapshot?.source === dataSource
      ? snapshot
      : null;

  const vendor =
    currentSnapshot?.profile?.vendor ?? null;

  const permissions =
    currentSnapshot?.profile?.permissions ??
    EMPTY_PERMISSIONS;

  const history =
    currentSnapshot?.history ?? [];

  const performAction = useCallback(
    async (action, options = {}) => {
      if (mutationLock.current) {
        return {
          ok: false,
          code: "MUTATION_PENDING",
          message: "Another operation is in progress.",
        };
      }

      if (!currentSnapshot || loading || error) {
        return {
          ok: false,
          code: "PROFILE_NOT_READY",
          message: "Refresh your profile before continuing.",
        };
      }

      const method = ACTION_METHODS[action];

      if (
        !method ||
        typeof dataSource[method] !== "function"
      ) {
        const failure = {
          code: "INVALID_ACTION",
          message: "Unknown vendor profile action.",
          fields: {},
        };

        setMutationError(failure);

        return {
          ok: false,
          ...failure,
        };
      }

      const startedGeneration =
        generation.current;

      mutationLock.current = true;

      setMutationPending(true);
      setMutationError(null);
      setMutationSuccess(null);

      try {
        const result =
          await dataSource[method](options);

        if (
          generation.current === startedGeneration
        ) {
          setSnapshot(previous => ({
            source: dataSource,

            profile: result,

            history:
              previous?.source === dataSource
                ? previous.history
                : [],
          }));

          setMutationSuccess({
            action,

            message:
              SUCCESS_MESSAGES[action] ??
              "Operation completed successfully.",
          });

          refresh();
        }

        return {
          ok: true,
          ...result,
        };

      } catch (actionError) {
        const failure =
          normalizeError(actionError);

        if (
          generation.current === startedGeneration
        ) {
          setMutationError(failure);

          if (
            failure.code === "STATUS_CONFLICT" ||
            failure.code === "ACCOUNT_NOT_ACTIVE"
          ) {
            refresh();
          }
        }

        return {
          ok: false,
          ...failure,
        };

      } finally {
        if (
          generation.current === startedGeneration
        ) {
          mutationLock.current = false;
          setMutationPending(false);
        }
      }
    },

    [
      dataSource,
      currentSnapshot,
      loading,
      error,
      refresh,
    ]
  );

  const createProfile = useCallback(
    (profile, evidenceReference) =>
      performAction(
        PROFILE_ACTION.CREATE,
        {
          profile,
          evidenceReference,
        }
      ),

    [performAction]
  );

  const updateProfile = useCallback(
    (profile, expectedVendor) =>
      performAction(
        PROFILE_ACTION.UPDATE,
        {
          profile,
          expectedVendor,
        }
      ),

    [performAction]
  );

  const resubmitVerification = useCallback(
    (evidenceReference, expectedVendor) =>
      performAction(
        PROFILE_ACTION.RESUBMIT,
        {
          evidenceReference,
          expectedVendor,
        }
      ),

    [performAction]
  );

  const updateEvidence = useCallback(
    (evidenceReference, expectedVendor) =>
      performAction(
        PROFILE_ACTION.UPDATE_EVIDENCE,
        {
          evidenceReference,
          expectedVendor,
        }
      ),

    [performAction]
  );

  return {
    dataMode: dataSource?.mode,

    isMock:
      dataSource?.mode === "MOCK",

    vendor,
    permissions,
    history,

    hasProfile: Boolean(vendor),

    loading:
      loading ||
      (!currentSnapshot && !error),

    error,

    isEmpty:
      Boolean(currentSnapshot) &&
      !loading &&
      !error &&
      !vendor,

    mutationPending,
    mutationError,
    mutationSuccess,

    createProfile,
    updateProfile,
    resubmitVerification,
    updateEvidence,

    refresh,
    retry: refresh,
    clearMutationFeedback,
  };
}
