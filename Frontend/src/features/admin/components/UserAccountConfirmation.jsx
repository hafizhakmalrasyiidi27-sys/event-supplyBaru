import React, {
  useState,
  useRef,
  useId,
} from "react";

import DashboardIcon from
  "../../dashboard-shared/components/DashboardIcon.jsx";

import {
  ManagementStatusBadge,
} from "../../dashboard-shared/components/ManagementComponents.jsx";

import {
  ACCOUNT_ACTION,
  ACCOUNT_LIMITS,
  validateAccountReason,
} from "../domain/userManagementRules.js";

export default function UserAccountConfirmation({
  action,
  reviewedUser,
  currentUser,
  availableActions = [],
  loading = false,
  pending = false,
  onConfirm,
  onCancel,
}) {
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [localPending, setLocalPending] = useState(false);
  const [submitError, setSubmitError] = useState(null);

  const submissionLock = useRef(false);

  const reasonId = useId();
  const errorId = useId();

  const isSuspend =
    action === ACCOUNT_ACTION.SUSPEND;

  const busy =
    pending || localPending;

  const staleReview =
    !currentUser ||
    currentUser.id !== reviewedUser.id ||
    currentUser.version !== reviewedUser.version;

  const actionAvailable =
    availableActions.includes(action);

  const validation =
    validateAccountReason(reason, {
      required: isSuspend,
    });

  const nextStatus =
    isSuspend ? "SUSPENDED" : "ACTIVE";

  const canSubmit =
    !busy &&
    !loading &&
    !staleReview &&
    actionAvailable &&
    confirmed &&
    validation.ok;

  const reasonError =
    submitted && !validation.ok
      ? validation.fields?.reason
      : null;

  async function handleSubmit(event) {
    event.preventDefault();

    setSubmitted(true);

    if (
      submissionLock.current ||
      !canSubmit
    ) {
      return;
    }

    submissionLock.current = true;

    setLocalPending(true);
    setSubmitError(null);

    try {
      const result = await onConfirm(action, {
        expectedVersion: reviewedUser.version,
        reason: validation.data,
      });

      if (!result?.ok && !result?.obsolete) {
        setSubmitError(
          result?.error?.message ||
          "Unable to update account status."
        );
      }
    } catch (error) {
      setSubmitError(
        error?.message ||
        "Unable to update account status."
      );
    } finally {
      submissionLock.current = false;
      setLocalPending(false);
    }
  }

  return (
    <form
      className="es-user-confirm"
      onSubmit={handleSubmit}
      noValidate
      aria-busy={busy}
    >
      <header className="es-user-confirm__header">
        <span
          className={[
            "es-user-confirm__icon",
            isSuspend
              ? "es-user-confirm__icon--danger"
              : "es-user-confirm__icon--success",
          ].join(" ")}
        >
          <DashboardIcon
            name="verification"
            size={24}
          />
        </span>

        <div>
          <h3>
            {isSuspend
              ? "Suspend Account"
              : "Reactivate Account"}
          </h3>

          <p>Confirm account status change.</p>
        </div>
      </header>

      <div className="es-user-confirm__target">
        <strong>{reviewedUser.name}</strong>

        <small>
          {reviewedUser.id}
          {" | "}
          {reviewedUser.role}
        </small>

        <div className="es-user-confirm__transition">
          <ManagementStatusBadge
            status={reviewedUser.accountStatus}
          />

          <span aria-hidden="true">&rarr;</span>

          <ManagementStatusBadge
            status={nextStatus}
          />
        </div>
      </div>

      <div
        className={[
          "es-user-confirm__warning",
          isSuspend
            ? "es-user-confirm__warning--danger"
            : "es-user-confirm__warning--success",
        ].join(" ")}
      >
        <strong>
          {isSuspend
            ? "Account access will be restricted"
            : "Account status will be restored"}
        </strong>

        <p>
          {isSuspend
            ? "Production suspension must block access and revoke applicable sessions. Existing account records will be preserved."
            : "Production reactivation requires a fresh login. Existing account records will be preserved."}
        </p>

        {reviewedUser.role === "VENDOR" && (
          <p>
            Store verification status will not
            automatically change.
          </p>
        )}
      </div>

      {staleReview && (
        <div
          className="es-user-confirm__error"
          role="alert"
        >
          Account data has changed since this
          review began. Cancel this confirmation
          and review the latest account information.
        </div>
      )}

      <div className="es-user-confirm__field">
        <label htmlFor={reasonId}>
          {isSuspend
            ? "Suspension Reason *"
            : "Reactivation Reason (optional)"}
        </label>

        <textarea
          id={reasonId}
          value={reason}
          rows={4}
          maxLength={ACCOUNT_LIMITS.reason.max}
          required={isSuspend}
          disabled={busy || staleReview}
          aria-invalid={Boolean(reasonError)}
          aria-describedby={
            reasonError ? errorId : undefined
          }
          onChange={event => {
            setReason(event.target.value);
            setSubmitError(null);
          }}
          placeholder={
            isSuspend
              ? "Explain why this account is being suspended..."
              : "Enter the reason for account reactivation..."
          }
        />

        <div className="es-user-confirm__field-meta">
          {reasonError ? (
            <span
              id={errorId}
              className="es-user-confirm__field-error"
            >
              {reasonError}
            </span>
          ) : (
            <span>
              {isSuspend
                ? "A reason is required."
                : "You may leave this field empty."}
            </span>
          )}

          <span>
            {reason.length}
            {" / "}
            {ACCOUNT_LIMITS.reason.max}
          </span>
        </div>
      </div>

      <label className="es-user-confirm__checkbox">
        <input
          type="checkbox"
          checked={confirmed}
          disabled={busy || staleReview}
          onChange={event =>
            setConfirmed(event.target.checked)
          }
        />

        <span>
          I have reviewed this account and
          confirm the status change.
        </span>
      </label>

      {submitError && (
        <div
          className="es-user-confirm__error"
          role="alert"
        >
          {submitError}
        </div>
      )}

      <aside className="es-user-confirm__demo">
        DEMO MODE - This action only affects
        simulated account data.
      </aside>

      <div className="es-user-confirm__footer">
        <button
          type="button"
          className="es-users-button"
          disabled={busy}
          onClick={onCancel}
        >
          Cancel
        </button>

        <button
          type="submit"
          className={[
            "es-user-confirm__submit",
            isSuspend
              ? "es-user-confirm__submit--danger"
              : "es-user-confirm__submit--primary",
          ].join(" ")}
          disabled={!canSubmit}
        >
          {busy
            ? "Processing..."
            : isSuspend
              ? "Confirm Suspension"
              : "Confirm Reactivation"}
        </button>
      </div>
    </form>
  );
}
