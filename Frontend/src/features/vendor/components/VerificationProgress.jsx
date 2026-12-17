import React from "react";

import DashboardIcon from "../../dashboard-shared/components/DashboardIcon.jsx";

import {
  ManagementStatusBadge,
} from "../../dashboard-shared/components/ManagementComponents.jsx";

export function formatProfileDate(value) {
  if (!value) return "-";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "-";
  }

  return new Intl.DateTimeFormat("id-ID", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Jakarta",
  }).format(date) + " WIB";
}

export default function VerificationProgress({
  vendor,
  permissions,
  onResubmit,
  onUpdateEvidence,
  disabled = false,
}) {
  const status = vendor.verificationStatus;

  const evidenceAvailable =
    vendor.evidence?.available === true &&
    Boolean(vendor.evidence?.reference?.trim());

  const reviewed = [
    "VERIFIED",
    "REJECTED",
    "SUSPENDED",
  ].includes(status);

  const steps = [
    {
      title: "Store profile completed",
      detail: "Business information is available.",
      state: "complete",
    },
    {
      title: "Evidence submitted",
      detail: evidenceAvailable
        ? "Verification evidence is available."
        : "Evidence has not been submitted.",
      state: evidenceAvailable
        ? "complete"
        : "waiting",
    },
    {
      title: "Administrator review",
      detail: reviewed
        ? "Review decision is available."
        : "Waiting for administrator review.",
      state: reviewed
        ? "complete"
        : status === "PENDING"
          ? "current"
          : "waiting",
    },
    {
      title: "Store verified",
      detail:
        status === "VERIFIED"
          ? "Verification successfully completed."
          : status === "REJECTED"
            ? "Evidence correction is required."
            : status === "SUSPENDED"
              ? "Verification is suspended."
              : "Awaiting verification decision.",
      state:
        status === "VERIFIED"
          ? "complete"
          : status === "REJECTED"
            ? "failed"
            : status === "SUSPENDED"
              ? "restricted"
              : "waiting",
    },
  ];

  return (
    <section className="es-vprofile-card">

      <div className="es-vprofile-card__heading">
        <div>
          <h2>Verification Progress</h2>
          <p>Track your store verification.</p>
        </div>

        <ManagementStatusBadge status={status} />
      </div>

      <ol className="es-vprofile-progress">
        {steps.map((step, index) => (
          <li
            key={step.title}
            className={
              "es-vprofile-progress__step " +
              "es-vprofile-progress__step--" +
              step.state
            }
          >
            <span
              className="es-vprofile-progress__marker"
              aria-hidden="true"
            >
              {step.state === "complete"
                ? "✓"
                : step.state === "failed"
                  ? "!"
                  : index + 1}
            </span>

            <div>
              <strong>{step.title}</strong>
              <p>{step.detail}</p>
            </div>

          </li>
        ))}
      </ol>

      <div className="es-vprofile-divider" />

      <div className="es-vprofile-card__heading">
        <div>
          <h2>Verification Evidence</h2>
          <p>Private verification reference.</p>
        </div>
      </div>

      {evidenceAvailable ? (
        <div className="es-vprofile-evidence">

          <DashboardIcon name="audit" size={32} />

          <div>
            <strong>
              {vendor.evidence.reference}
            </strong>

            <p>{vendor.isMock ? 'Mock evidence reference' : 'Private verification reference'}</p>

            <small>
              {formatProfileDate(
                vendor.evidence.submittedAt
              )}
            </small>
          </div>

        </div>
      ) : (
        <p className="es-vprofile-note">
          No verification evidence available.
        </p>
      )}

      {vendor.reviewNote &&
        ["REJECTED", "SUSPENDED"].includes(status) && (
          <div className="es-vprofile-feedback">
            <strong>Administrator Feedback</strong>
            <p>{vendor.reviewNote}</p>
          </div>
      )}

      {permissions.canResubmit && (
        <button
          type="button"
          className="es-vprofile-button es-vprofile-button--full"
          onClick={onResubmit}
          disabled={disabled || !onResubmit}
        >
          Resubmit Verification
        </button>
      )}

      {permissions.canUpdateEvidence && (
        <button
          type="button"
          className="es-vprofile-button es-vprofile-button--outline es-vprofile-button--full"
          onClick={onUpdateEvidence}
          disabled={disabled || !onUpdateEvidence}
        >
          Update Evidence
        </button>
      )}

      <p className="es-vprofile-note">
        Gunakan referensi usaha yang relevan. Hindari kredensial atau dokumen identitas pribadi.
      </p>

    </section>
  );
}
