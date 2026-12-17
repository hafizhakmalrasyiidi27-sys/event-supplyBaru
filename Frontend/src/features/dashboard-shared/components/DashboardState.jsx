import React from "react";
import DashboardIcon from "./DashboardIcon.jsx";
import "../styles/dashboardState.css";

export default function DashboardState({
  status = "empty",
  onRetry,
}) {
  if (status === "loading") {
    return (
      <section
        className="es-dashboard-state"
        role="status"
        aria-busy="true"
        aria-label="Memuat data dashboard"
      >
        <div
          className="es-dashboard-state__skeleton"
          aria-hidden="true"
        >
          <div className="es-dashboard-state__skeleton-overview">

            <div className="es-dashboard-state__skeleton-hero">
              <span />
              <span />
              <span />
            </div>

            <div className="es-dashboard-state__skeleton-statistics">

              {[0, 1, 2, 3].map((item) => (
                <div
                  key={item}
                  className="es-dashboard-state__skeleton-card"
                >
                  <span />
                  <span />
                </div>
              ))}

            </div>

          </div>

          <div className="es-dashboard-state__skeleton-panels">

            {[0, 1, 2, 3].map((item) => (
              <div
                key={item}
                className="es-dashboard-state__skeleton-panel"
              >
                <span />
                <div />
              </div>
            ))}

          </div>
        </div>

        <p className="es-dashboard-state__loading-text">
          Memuat data dashboard...
        </p>
      </section>
    );
  }

  const isError = status === "error";

  return (
    <section
      className="es-dashboard-state es-dashboard-state--message"
      role={isError ? "alert" : "status"}
    >
      <div
        className={
          isError
            ? "es-dashboard-state__icon es-dashboard-state__icon--error"
            : "es-dashboard-state__icon"
        }
        aria-hidden="true"
      >
        <DashboardIcon
          name={isError ? "audit" : "products"}
          size={48}
        />
      </div>

      <h2 className="es-dashboard-state__title">
        {isError
          ? "Gagal memuat dashboard"
          : "Belum ada data dashboard"}
      </h2>

      <p className="es-dashboard-state__description">
        {isError
          ? "Terjadi kendala saat memuat data. Silakan coba kembali."
          : "Data marketplace akan ditampilkan ketika sudah tersedia."}
      </p>

      {isError && typeof onRetry === "function" && (
        <button
          type="button"
          className="es-dashboard-state__retry"
          onClick={onRetry}
        >
          Coba Lagi
        </button>
      )}

    </section>
  );
}
