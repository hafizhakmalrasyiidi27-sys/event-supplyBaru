/**
 * Event Supply - Shared Management Components
 * Scope: Admin Center & Vendor Center
 *
 * Reuses existing dashboard design tokens and icons.
 * Does not replace global shared components.
 */

import React from "react";
import DashboardIcon from "./DashboardIcon.jsx";

import "../styles/dashboardTokens.css";
import "../styles/managementComponents.css";

const STATUS_CONFIG = Object.freeze({
  PENDING: {
    label: "Pending",
    tone: "warning",
  },
  VERIFIED: {
    label: "Verified",
    tone: "success",
  },
  REJECTED: {
    label: "Rejected",
    tone: "danger",
  },
  SUSPENDED: {
    label: "Suspended",
    tone: "neutral",
  },
  ACTIVE: {
    label: "Active",
    tone: "success",
  },
});

const VALID_TONES = [
  "blue",
  "success",
  "warning",
  "danger",
  "neutral",
];

function resolveTone(tone) {
  return VALID_TONES.includes(tone)
    ? tone
    : "neutral";
}

export function ManagementPageHeader({
  eyebrow,
  title,
  description,
  icon = "verification",
  isMock = false,
}) {
  return (
    <section className="es-mgmt-header">

      <div className="es-mgmt-header__content">

        {eyebrow && (
          <p className="es-mgmt-header__eyebrow">
            {eyebrow}
          </p>
        )}

        <h1 className="es-mgmt-header__title">
          {title}
        </h1>

        {description && (
          <p className="es-mgmt-header__description">
            {description}
          </p>
        )}

        {isMock && (
          <span className="es-mgmt-header__demo">
            DEMO DATA
          </span>
        )}

      </div>

      <div
        className="es-mgmt-header__illustration"
        aria-hidden="true"
      >
        <DashboardIcon name={icon} size={76} />
      </div>

    </section>
  );
}

export function ManagementSummaryCard({
  title,
  value,
  description,
  icon = "store",
  tone = "blue",
  selected = false,
  onClick,
  disabled = false,
}) {
  const clickable =
    typeof onClick === "function";

  const safeTone = resolveTone(tone);

  const className = [
    "es-mgmt-summary-card",
    clickable
      ? "es-mgmt-summary-card--interactive"
      : "",
    selected
      ? "es-mgmt-summary-card--selected"
      : "",
  ].filter(Boolean).join(" ");

  const content = (
    <>
      <span className="es-mgmt-summary-card__header">

        <span className="es-mgmt-summary-card__title">
          {title}
        </span>

        <span
          className={
            "es-mgmt-summary-card__icon " +
            "es-mgmt-tone--" + safeTone
          }
          aria-hidden="true"
        >
          <DashboardIcon name={icon} size={24} />
        </span>

      </span>

      <span className="es-mgmt-summary-card__value">
        {value ?? "-"}
      </span>

      {description && (
        <span className="es-mgmt-summary-card__description">
          {description}
        </span>
      )}
    </>
  );

  if (clickable) {
    return (
      <button
        type="button"
        className={className}
        aria-pressed={selected}
        disabled={disabled}
        onClick={onClick}
      >
        {content}
      </button>
    );
  }

  return (
    <article className={className}>
      {content}
    </article>
  );
}

export function ManagementStatusBadge({
  status,
  label,
}) {
  const config =
    Object.hasOwn(STATUS_CONFIG, status)
      ? STATUS_CONFIG[status]
      : {
          label: "Unknown",
          tone: "neutral",
        };

  return (
    <span
      className={
        "es-mgmt-status-badge " +
        "es-mgmt-tone--" + config.tone
      }
    >
      <span
        className="es-mgmt-status-badge__dot"
        aria-hidden="true"
      />

      {label ?? config.label}
    </span>
  );
}

export function ManagementState({
  status = "empty",
  title,
  description,
  onRetry,
  onReset,
}) {
  if (status === "loading") {
    return (
      <section
        className="es-mgmt-state"
        role="status"
        aria-busy="true"
      >
        <p className="es-mgmt-state__loading-label">
          {title ?? "Memuat data..."}
        </p>

        <div
          className="es-mgmt-state__skeleton"
          aria-hidden="true"
        >
          {[0, 1, 2, 3, 4].map(item => (
            <div
              key={item}
              className="es-mgmt-state__skeleton-row"
            >
              <span />
              <span />
              <span />
            </div>
          ))}
        </div>

      </section>
    );
  }

  const isError = status === "error";

  const callback = isError
    ? onRetry
    : onReset;

  return (
    <section
      className="es-mgmt-state es-mgmt-state--message"
      role={isError ? "alert" : "status"}
    >

      <div
        className={
          "es-mgmt-state__icon " +
          (isError
            ? "es-mgmt-tone--danger"
            : "es-mgmt-tone--blue")
        }
      >
        <DashboardIcon
          name={isError ? "audit" : "store"}
          size={38}
        />
      </div>

      <h2 className="es-mgmt-state__title">
        {title ?? (
          isError
            ? "Gagal memuat data"
            : "Belum ada data"
        )}
      </h2>

      <p className="es-mgmt-state__description">
        {description ?? (
          isError
            ? "Silakan coba kembali."
            : "Tidak ada data yang dapat ditampilkan."
        )}
      </p>

      {typeof callback === "function" && (
        <button
          type="button"
          className="es-mgmt-state__button"
          onClick={callback}
        >
          {isError
            ? "Coba Lagi"
            : "Reset Filter"}
        </button>
      )}

    </section>
  );
}
