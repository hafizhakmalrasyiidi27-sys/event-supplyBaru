import React from "react";

import DashboardIcon from
  "../../dashboard-shared/components/DashboardIcon.jsx";

export default function UserManagementSummary({
  summary,
  query,
  onRoleChange,
  onStatusChange,
  onReset,
  loading = false,
}) {
  const cards = [
    {
      key: "total",
      label: "Total Users",
      icon: "users",
      tone: "blue",
      selected:
        query.role === "ALL" &&
        query.accountStatus === "ALL" &&
        !query.search.trim(),
      onClick: onReset,
    },
    {
      key: "active",
      label: "Active Accounts",
      icon: "users",
      tone: "green",
      selected:
        query.accountStatus === "ACTIVE",
      onClick: () => onStatusChange(
        query.accountStatus === "ACTIVE"
          ? "ALL"
          : "ACTIVE"
      ),
    },
    {
      key: "suspended",
      label: "Suspended Accounts",
      icon: "verification",
      tone: "red",
      selected:
        query.accountStatus === "SUSPENDED",
      onClick: () => onStatusChange(
        query.accountStatus === "SUSPENDED"
          ? "ALL"
          : "SUSPENDED"
      ),
    },
    {
      key: "students",
      label: "Students",
      icon: "users",
      tone: "blue",
      selected: query.role === "STUDENT",
      onClick: () => onRoleChange(
        query.role === "STUDENT"
          ? "ALL"
          : "STUDENT"
      ),
    },
    {
      key: "vendors",
      label: "Vendors",
      icon: "store",
      tone: "blue",
      selected: query.role === "VENDOR",
      onClick: () => onRoleChange(
        query.role === "VENDOR"
          ? "ALL"
          : "VENDOR"
      ),
    },
    {
      key: "admins",
      label: "Administrators",
      icon: "verification",
      tone: "blue",
      selected: query.role === "ADMIN",
      onClick: () => onRoleChange(
        query.role === "ADMIN"
          ? "ALL"
          : "ADMIN"
      ),
    },
  ];

  return (
    <section
      className="es-users-summary"
      aria-label="User account summary"
      aria-busy={loading}
    >
      {cards.map(card => (
        <button
          key={card.key}
          type="button"
          className={[
            "es-users-stat",
            card.selected
              ? "es-users-stat--selected"
              : "",
          ].filter(Boolean).join(" ")}
          aria-pressed={card.selected}
          disabled={!summary}
          onClick={card.onClick}
        >
          <span
            className={
              `es-users-stat__icon es-users-tone--${card.tone}`
            }
          >
            <DashboardIcon
              name={card.icon}
              size={21}
            />
          </span>

          <div className="es-users-stat__content">
            <span className="es-users-stat__label">
              {card.label}
            </span>

            <strong className="es-users-stat__value">
              {summary
                ? summary[card.key].toLocaleString("id-ID")
                : "-"}
            </strong>
          </div>
        </button>
      ))}
    </section>
  );
}
