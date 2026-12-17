
import React from "react";

const roleLabels = {
  ADMIN: "Administrator",
  VENDOR: "Vendor",
  STUDENT: "Student",
};

export default function DashboardHeader({
  centerName,
  pageTitle,
  user,
}) {
  const displayName =
    user?.name?.trim() || "Pengguna";

  const roleLabel =
    roleLabels[user?.role] || "";

  const initial =
    displayName.charAt(0).toUpperCase();

  return (
    <div className="es-dashboard-header">

      <div className="es-dashboard-header__heading">
        <p className="es-dashboard-header__breadcrumb">
          {centerName} / {pageTitle}
        </p>

        <h1 className="es-dashboard-header__title">
          {pageTitle}
        </h1>
      </div>

      {user && (
        <div className="es-dashboard-header__profile">

          <div
            className="es-dashboard-header__avatar"
            aria-hidden="true"
          >
            {initial}
          </div>

          <div className="es-dashboard-header__user-info">

            <span className="es-dashboard-header__user-name">
              {displayName}
            </span>

            <span className="es-dashboard-header__user-role">
              {roleLabel}
            </span>

          </div>
        </div>
      )}

    </div>
  );
}
