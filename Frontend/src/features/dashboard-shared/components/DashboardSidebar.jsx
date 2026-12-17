import React from "react";
import DashboardIcon from "./DashboardIcon.jsx";
import "../styles/dashboardSidebar.css";

export default function DashboardSidebar({
  centerName,
  menuGroups = [],
  activeItem,
  onNavigate,
  onLogout,
}) {
  return (
    <div className="es-dashboard-sidebar">

      {/* Event Supply Brand */}

      <div className="es-dashboard-sidebar__brand">

        <div
          className="es-dashboard-sidebar__logo"
          aria-hidden="true"
        >
          <svg
            viewBox="0 0 32 32"
            fill="none"
            stroke="#ffffff"
            strokeWidth="1.4"
            strokeLinejoin="round"
            focusable="false"
          >
            <path d="M3 9L16 3L29 9L16 16Z" />
            <path d="M3 9V23L16 30V16Z" />
            <path d="M16 16L29 9V23L16 30Z" />
            <path d="M10 6L23 13V20" />
          </svg>
        </div>

        <div className="es-dashboard-sidebar__brand-name">
          <span>event.</span>
          <span>supply</span>
        </div>

      </div>

      {/* Workspace Identity */}

      <div className="es-dashboard-sidebar__workspace-card">

        <div
          className="es-dashboard-sidebar__workspace-icon"
          aria-hidden="true"
        >
          <DashboardIcon
            name={
              centerName === "Admin Center"
                ? "verification"
                : "store"
            }
            size={22}
          />
        </div>

        <div className="es-dashboard-sidebar__workspace-info">
          <strong>{centerName}</strong>
          <span>Platform Workspace</span>
        </div>

      </div>

      {/* Existing Navigation */}

      <nav
        className="es-dashboard-sidebar__navigation"
        aria-label={`${centerName} navigation`}
      >
        {menuGroups.map((group) => (
          <div
            className="es-dashboard-sidebar__group"
            key={group.id}
          >
            <p className="es-dashboard-sidebar__group-title">
              {group.label}
            </p>

            {group.items.map((item) => (
              <button
                key={item.id}
                type="button"
                className={
                  activeItem === item.id
                    ? "es-dashboard-sidebar__item es-dashboard-sidebar__item--active"
                    : "es-dashboard-sidebar__item"
                }
                aria-current={
                  activeItem === item.id
                    ? "page"
                    : undefined
                }
                disabled={!onNavigate || item.disabled}
                onClick={() => onNavigate?.(item)}
              >
                {item.icon && (
                  <span
                    className="es-dashboard-sidebar__item-icon"
                    aria-hidden="true"
                  >
                    {item.icon}
                  </span>
                )}

                <span>{item.label}</span>
              </button>
            ))}
          </div>
        ))}
      </nav>

      {/* Decorative Procurement Identity */}

      <div className="es-dashboard-sidebar__brand-message">

        <svg
          viewBox="0 0 58 42"
          fill="none"
          stroke="#013880"
          strokeWidth="1.6"
          strokeLinejoin="round"
          aria-hidden="true"
          focusable="false"
        >
          <path
            d="M2 3H33V24H2Z"
            fill="#bfdbfe"
          />
          <path d="M2 3L17.5 15L33 3" />

          <path
            d="M31 19H55V39H31Z"
            fill="#93c5fd"
          />
          <path d="M31 19L43 29L55 19" />
        </svg>

        <strong>
          Better events,
          <br />
          simpler procurement.
        </strong>

        <span>One-stop event supply.</span>

      </div>

      {/* Existing Logout */}

      <div className="es-dashboard-sidebar__footer">
        <button
          type="button"
          className="es-dashboard-sidebar__logout"
          onClick={onLogout}
          disabled={!onLogout}
        >
          <DashboardIcon name="logout" size={22} />
          <span>Logout</span>
        </button>
      </div>

    </div>
  );
}
