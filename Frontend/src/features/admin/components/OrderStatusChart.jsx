import React, { useId, useState } from "react";
import "../styles/orderStatusChart.css";

const formatNumber = new Intl.NumberFormat("id-ID");

const formatPercentage = new Intl.NumberFormat("id-ID", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

const statusConfig = [
  {
    status: "WAITING_QUOTE",
    label: "Waiting Quote",
    color: "#94a3b8",
  },
  {
    status: "PENDING",
    label: "Pending",
    color: "#f59e0b",
  },
  {
    status: "CONFIRMED",
    label: "Confirmed",
    color: "#60a5fa",
  },
  {
    status: "PROCESSING",
    label: "Processing",
    color: "#2563eb",
  },
  {
    status: "COMPLETED",
    label: "Completed",
    color: "#16a34a",
  },
  {
    status: "REJECTED",
    label: "Rejected",
    color: "#ef4444",
  },
  {
    status: "CANCELLED",
    label: "Cancelled",
    color: "#64748b",
  },
];

export default function OrderStatusChart({ data, scopeLabel = "Current Status Snapshot" }) {
  const chartId = useId();

  const [selectedStatus, setSelectedStatus] =
    useState(null);

  // Missing data state.

  if (
    data == null ||
    (Array.isArray(data) && data.length === 0)
  ) {
    return (
      <section className="es-admin-dashboard__panel">
        <h3 className="es-admin-dashboard__panel-title">
          Order Status Distribution
        </h3>

        <p role="status">
          Data status pesanan belum tersedia.
        </p>
      </section>
    );
  }

  // Validate order status data.

  const validData =
    Array.isArray(data) &&
    data.length === statusConfig.length &&
    data.every(
      (item) =>
        statusConfig.some(
          (config) => config.status === item?.status
        ) &&
        Number.isSafeInteger(item?.count) &&
        item.count >= 0
    ) &&
    new Set(data.map((item) => item.status)).size ===
      data.length;

  if (!validData) {
    return (
      <section className="es-admin-dashboard__panel">
        <h3 className="es-admin-dashboard__panel-title">
          Order Status Distribution
        </h3>

        <p role="alert">
          Data status pesanan tidak valid.
        </p>
      </section>
    );
  }

  // Normalize display order.

  const statuses = statusConfig.map((config) => ({
    ...config,

    count: data.find(
      (item) => item.status === config.status
    ).count,
  }));

  // Calculate total orders.

  const totalOrders = statuses.reduce(
    (sum, item) => sum + item.count,
    0
  );

  // Calculate status percentages.

  const distribution = statuses.map((item) => ({
    ...item,

    percentage:
      totalOrders > 0
        ? (item.count / totalOrders) * 100
        : 0,
  }));

  const selectedItem = distribution.find(
    (item) => item.status === selectedStatus
  );

  function handleSelect(status) {
    setSelectedStatus((previous) =>
      previous === status ? null : status
    );
  }

  return (
    <section
      className="es-admin-dashboard__panel es-order-status"
      aria-labelledby={`${chartId}-title`}
    >

      {/* Panel heading */}

      <div className="es-order-status__heading">

        <div>
          <h3
            id={`${chartId}-title`}
            className="es-admin-dashboard__panel-title"
          >
            Order Status Distribution
          </h3>

          <p className="es-admin-dashboard__panel-description">
            {scopeLabel}
          </p>
        </div>

        <span className="es-order-status__total">
          {formatNumber.format(totalOrders)} Orders
        </span>

      </div>

      {/* Interactive status bars */}

      <div
        className="es-order-status__distribution"
        role="group"
        aria-label="Distribusi status pesanan"
      >

        {distribution.map((item) => (
          <button
            key={item.status}
            type="button"
            className={
              selectedStatus === item.status
                ? "es-order-status__row es-order-status__row--active"
                : "es-order-status__row"
            }
            aria-pressed={
              selectedStatus === item.status
            }
            aria-label={
              `${item.label}: ${item.count} pesanan, ` +
              (
                totalOrders > 0
                  ? `${formatPercentage.format(item.percentage)} persen`
                  : "persentase tidak tersedia"
              )
            }
            onClick={() => handleSelect(item.status)}
          >

            <span
              className="es-order-status__dot"
              style={{
                backgroundColor: item.color,
              }}
              aria-hidden="true"
            />

            <span className="es-order-status__label">
              {item.label}
            </span>

            <span
              className="es-order-status__track"
              aria-hidden="true"
            >
              <span
                className="es-order-status__bar"
                style={{
                  width: `${item.percentage}%`,
                  backgroundColor: item.color,
                }}
              />
            </span>

            <strong className="es-order-status__count">
              {formatNumber.format(item.count)}
            </strong>

          </button>
        ))}

      </div>

      {/* Selected status detail */}

      <div
        className="es-order-status__detail"
        aria-live="polite"
      >

        <span>
          {selectedItem
            ? selectedItem.label
            : "Total Orders"}
        </span>

        <strong>
          {selectedItem
            ? `${formatNumber.format(selectedItem.count)} pesanan`
            : `${formatNumber.format(totalOrders)} pesanan`}

          {selectedItem && totalOrders > 0 && (
            <>
              {" - "}
              {formatPercentage.format(
                selectedItem.percentage
              )}%
            </>
          )}
        </strong>

      </div>

    </section>
  );
}
