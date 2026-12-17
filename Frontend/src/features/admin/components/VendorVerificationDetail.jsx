/**
 * Event Supply - Vendor Verification Detail
 * Feature: A02
 *
 * Presents vendor details and confirmation controls.
 * All status mutations are delegated to the React hook.
 */

import React, {
  useEffect,
  useRef,
  useState,
} from "react";

import DashboardIcon
  from "../../dashboard-shared/components/DashboardIcon.jsx";

import {
  ManagementStatusBadge,
  ManagementState,
} from "../../dashboard-shared/components/ManagementComponents.jsx";

import {
  validateVerificationAction,
} from "../domain/vendorVerificationRules.js";

import "../styles/vendorVerificationDetail.css";

const ACTION_CONFIG = {
  APPROVE: {
    label: "Approve Vendor",
    description:
      "Confirm that the submitted verification evidence has been reviewed.",
    tone: "success",
    requiresEvidence: true,
  },

  REJECT: {
    label: "Reject Vendor",
    description:
      "Reject this verification request and provide a reason for correction.",
    tone: "danger",
    requiresReason: true,
  },

  SUSPEND: {
    label: "Suspend Verification",
    description:
      "Suspend the store verification status without changing the account status.",
    tone: "danger",
    requiresReason: true,
  },

  REINSTATE: {
    label: "Reinstate Verification",
    description:
      "Restore verification after reviewing the evidence and account eligibility.",
    tone: "success",
    requiresEvidence: true,
  },
};

function formatDate(value, includeTime = false) {
  if (!value) return "-";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "-";

  const options = {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Jakarta",
  };

  if (includeTime) {
    options.hour = "2-digit";
    options.minute = "2-digit";
    options.hourCycle = "h23";
  }

  return new Intl.DateTimeFormat(
    "id-ID",
    options
  ).format(date) + (includeTime ? " WIB" : "");
}

function DetailField({ label, children, wide = false }) {
  return (
    <div
      className={
        "es-vdetail-field" +
        (wide ? " es-vdetail-field--wide" : "")
      }
    >
      <dt>{label}</dt>
      <dd>{children ?? "-"}</dd>
    </div>
  );
}

function ActionConfirmation({
  action,
  vendor,
  pending,
  onCancel,
  onConfirm,
}) {
  const config = ACTION_CONFIG[action];

  const [reason, setReason] = useState("");
  const [reviewed, setReviewed] = useState(false);

  const [reviewedVendor] = useState(
    () => structuredClone(vendor)
  );

  const staleReview =
    JSON.stringify(reviewedVendor) !==
    JSON.stringify(vendor);

  useEffect(() => {
    if (staleReview) {
      setReviewed(false);
    }
  }, [staleReview]);

  if (!config) return null;

  const validation = validateVerificationAction({
    vendor,
    action,
    actorRole: "ADMIN",
    reason,
    evidenceReviewed: reviewed,
  });

  async function handleSubmit(event) {
    event.preventDefault();

    if (
      pending ||
      !validation.ok ||
      staleReview
    ) return;

    await onConfirm(action, {
      expectedVendor: reviewedVendor,
      reason: reason.trim(),
      evidenceReviewed: reviewed,
    });
  }

  return (
    <form
      className="es-vdetail-confirmation"
      onSubmit={handleSubmit}
    >
      <h3>Confirm {config.label}</h3>

      <p>{config.description}</p>

      {config.requiresEvidence && (
        <label className="es-vdetail-checkbox">
          <input
            type="checkbox"
            checked={reviewed}
            disabled={pending}
            onChange={event =>
              setReviewed(event.target.checked)
            }
          />

          <span>
            I have reviewed the verification evidence.
          </span>
        </label>
      )}

      {config.requiresReason && (
        <label className="es-vdetail-reason">
          <span>Reason for this action</span>

          <textarea
            value={reason}
            required
            rows={4}
            maxLength={500}
            disabled={pending}
            placeholder="Enter the reason..."
            onChange={event =>
              setReason(event.target.value)
            }
          />

          <small>{reason.length}/500 characters</small>
        </label>
      )}

      {!validation.ok && (
        <p className="es-vdetail-validation">
          {validation.message}
        </p>
      )}

      <div className="es-vdetail-actions">
        <button
          type="button"
          className="es-vdetail-button"
          disabled={pending}
          onClick={onCancel}
        >
          Cancel
        </button>

        <button
          type="submit"
          className={
            "es-vdetail-button es-vdetail-button--" +
            config.tone
          }
          disabled={pending || !validation.ok || staleReview}
        >
          {pending ? "Processing..." : "Confirm Action"}
        </button>
      </div>

    </form>
  );
}

function AuditHistory({ items }) {
  return (
    <section className="es-vdetail-section">
      <h3>Verification History</h3>

      <p className="es-vdetail-muted">
        Simulated verification activity log.
      </p>

      {items.length === 0 ? (
        <p className="es-vdetail-empty-history">
          No verification actions recorded.
        </p>
      ) : (
        <ol className="es-vdetail-history">
          {[...items].reverse().map(record => (
            <li key={record.id}>
              <span
                className="es-vdetail-history-icon"
                aria-hidden="true"
              >
                <DashboardIcon
                  name="audit"
                  size={22}
                />
              </span>

              <div>
                <strong>{record.action}</strong>

                <p>
                  {record.previousStatus}
                  {" -> "}
                  {record.nextStatus}
                </p>

                <small>
                  {record.actorId}
                  {" | "}
                  {formatDate(record.timestamp, true)}
                </small>

                {record.reason && (
                  <p>Reason: {record.reason}</p>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export default function VendorVerificationDetail({
  verification,
}) {
  const {
    selectedVendorId,
    selectedVendor,
    detailLoading,
    detailError,
    availableActions,
    auditHistory,
    mutationPending,
    mutationError,
    mutationSuccess,
    performAction,
    clearMutationFeedback,
    closeVendor,
    retry,
  } = verification;

  const [activeAction, setActiveAction] =
    useState(null);

  const dialogRef = useRef(null);
  const closeButtonRef = useRef(null);

  useEffect(() => {
    setActiveAction(null);
  }, [selectedVendorId]);

  useEffect(() => {
    const dialog = dialogRef.current;

    if (!dialog || !selectedVendorId) return;

    const previousFocus = document.activeElement;

    dialog.showModal();
    closeButtonRef.current?.focus();

    return () => {
      if (dialog.open) {
        dialog.close();
      }

      if (
        previousFocus instanceof HTMLElement &&
        previousFocus.isConnected
      ) {
        previousFocus.focus();
      }
    };
  }, [selectedVendorId]);

  async function handleConfirm(action, options) {
    const result = await performAction(
      action,
      options
    );

    if (result.ok) {
      setActiveAction(null);
    } else if (
      result.code === "STATUS_CONFLICT"
    ) {
      setActiveAction(null);
    }
  }

  if (!selectedVendorId) return null;

  return (
    <dialog
      ref={dialogRef}
      className="es-vdetail-dialog"
      aria-labelledby="es-vdetail-title"
      onCancel={event => {
        event.preventDefault();

        if (!mutationPending) {
          closeVendor();
        }
      }}
    >
      <div className="es-vdetail-header">
        <div>
          <span>ADMIN CENTER / VERIFICATION REVIEW</span>
          <h2 id="es-vdetail-title">
            Vendor Details
          </h2>
          <p>{selectedVendorId}</p>
        </div>

        <button
          ref={closeButtonRef}
          type="button"
          className="es-vdetail-close"
          aria-label="Close vendor details"
          disabled={mutationPending}
          onClick={closeVendor}
        >
          &times;
        </button>
      </div>

      <div className="es-vdetail-body">

        {mutationSuccess && (
          <div
            className="es-vdetail-feedback es-mgmt-tone--success"
            role="status"
          >
            <strong>Verification updated</strong>
            <p>
              {mutationSuccess.message}
            </p>
          </div>
        )}

        {mutationError && (
          <div
            className="es-vdetail-feedback es-mgmt-tone--danger"
            role="alert"
          >
            <strong>Action failed</strong>
            <p>{mutationError.message}</p>
          </div>
        )}

        {detailLoading ? (
          <ManagementState
            status="loading"
            title="Memuat detail vendor..."
          />
        ) : detailError ? (
          <ManagementState
            status="error"
            description={detailError.message}
            onRetry={retry}
          />
        ) : selectedVendor ? (
          <>
            <div className="es-vdetail-identity">
              <span className="es-vdetail-store-icon">
                <DashboardIcon name="store" size={38}/>
              </span>

              <div>
                <h3>{selectedVendor.storeName}</h3>
                <p>{selectedVendor.id}</p>

                <div className="es-vdetail-badges">
                  <ManagementStatusBadge
                    status={selectedVendor.verificationStatus}
                    label={
                      "Verification: " +
                      selectedVendor.verificationStatus
                    }
                  />

                  <ManagementStatusBadge
                    status={selectedVendor.accountStatus}
                    label={
                      "Account: " +
                      selectedVendor.accountStatus
                    }
                  />
                </div>
              </div>
            </div>

            <div
              className="es-vdetail-demo"
              role="note"
            >
              DEMO - All information and actions
              are simulated.
            </div>

            <section className="es-vdetail-section">
              <h3>Store Information</h3>

              <dl className="es-vdetail-grid">
                <DetailField label="Store Name" wide>
                  {selectedVendor.storeName}
                </DetailField>

                <DetailField label="Vendor ID">
                  {selectedVendor.id}
                </DetailField>

                <DetailField label="Submitted Date">
                  {formatDate(selectedVendor.submittedAt)}
                </DetailField>

                <DetailField label="Address" wide>
                  {selectedVendor.address}
                </DetailField>

                <DetailField label="Description" wide>
                  {selectedVendor.description}
                </DetailField>
              </dl>
            </section>

            <section className="es-vdetail-section">
              <h3>Owner Information</h3>

              <dl className="es-vdetail-grid">
                <DetailField label="Owner Name">
                  {selectedVendor.owner?.name}
                </DetailField>

                <DetailField label="Owner ID">
                  {selectedVendor.owner?.id}
                </DetailField>

                <DetailField label="Email" wide>
                  {selectedVendor.owner?.email}
                </DetailField>
              </dl>
            </section>

            <section className="es-vdetail-section">
              <h3>Verification Evidence</h3>

              {selectedVendor.evidence?.available ? (
                <div className="es-vdetail-evidence">
                  <DashboardIcon
                    name="quotation"
                    size={30}
                  />

                  <div>
                    <strong>
                      {selectedVendor.evidence.reference}
                    </strong>

                    <p>
                      Private mock evidence reference
                    </p>

                    <small>
                      Submitted:
                      {" "}
                      {formatDate(
                        selectedVendor.evidence.submittedAt
                      )}
                    </small>
                  </div>
                </div>
              ) : (
                <p>No verification evidence available.</p>
              )}

              <p className="es-vdetail-muted">
                DEMO reference only. No real document
                is stored or accessible.
              </p>

              {selectedVendor.reviewNote && (
                <div className="es-vdetail-note">
                  <strong>Review Note</strong>
                  <p>{selectedVendor.reviewNote}</p>
                </div>
              )}
            </section>

            <section className="es-vdetail-section">
              <h3>Verification Actions</h3>

              <p className="es-vdetail-muted">
                Verification status and account status
                are managed separately.
              </p>

              {activeAction ? (
                <ActionConfirmation
                  key={activeAction}
                  action={activeAction}
                  vendor={selectedVendor}
                  pending={mutationPending}
                  onCancel={() => {
                    setActiveAction(null);
                    clearMutationFeedback();
                  }}
                  onConfirm={handleConfirm}
                />
              ) : availableActions.length > 0 ? (
                <div className="es-vdetail-actions">

                  {availableActions.map(action => (
                    <button
                      type="button"
                      key={action}
                      disabled={mutationPending}
                      className={
                        "es-vdetail-button es-vdetail-button--" +
                        ACTION_CONFIG[action].tone
                      }
                      onClick={() => {
                        clearMutationFeedback();
                        setActiveAction(action);
                      }}
                    >
                      {ACTION_CONFIG[action].label}
                    </button>
                  ))}

                </div>
              ) : (
                <p className="es-vdetail-note">
                  No administrator action is available.
                  Rejected vendors must resubmit
                  verification through Vendor Center.
                </p>
              )}
            </section>

            <AuditHistory items={auditHistory}/>

          </>
        ) : null}

      </div>

      <div className="es-vdetail-footer">
        <button
          type="button"
          className="es-vdetail-button"
          disabled={mutationPending}
          onClick={closeVendor}
        >
          Close Details
        </button>
      </div>

    </dialog>
  );
}
