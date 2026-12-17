import React, { useId, useState } from "react";
import "../styles/vendorVerificationChart.css";

const formatNumber = new Intl.NumberFormat("id-ID");

const formatPercentage = new Intl.NumberFormat("id-ID", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

const statusConfig = [
  {
    status: "VERIFIED",
    label: "Verified",
    color: "#16a34a",
  },
  {
    status: "PENDING",
    label: "Pending",
    color: "#f59e0b",
  },
  {
    status: "REJECTED",
    label: "Rejected",
    color: "#ef4444",
  },
  {
    status: "SUSPENDED",
    label: "Suspended",
    color: "#94a3b8",
  },
];

export default function VendorVerificationChart({
  data,
  onManage,
}) {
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
          Vendor Verification
        </h3>

        <p role="status">
          Data verifikasi vendor belum tersedia.
        </p>
      </section>
    );
  }

  // Validate status data.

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
          Vendor Verification
        </h3>

        <p role="alert">
          Data verifikasi vendor tidak valid.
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

  const totalVendors = statuses.reduce(
    (sum, item) => sum + item.count,
    0
  );

  const pendingVendors = statuses.find(
    (item) => item.status === "PENDING"
  ).count;

  // Calculate donut chart segments.

  let cumulativePercentage = 0;

  const segments = statuses.map((item) => {
    const percentage =
      totalVendors > 0
        ? (item.count / totalVendors) * 100
        : 0;

    const segment = {
      ...item,
      percentage,
      offset: cumulativePercentage,
    };

    cumulativePercentage += percentage;

    return segment;
  });

  const selectedItem = segments.find(
    (item) => item.status === selectedStatus
  );

  function handleSelect(status) {
    setSelectedStatus((previous) =>
      previous === status ? null : status
    );
  }

  return (
    <section
      className="es-admin-dashboard__panel es-vendor-chart"
      aria-labelledby={`${chartId}-title`}
    >

      {/* Panel heading */}

      <div className="es-vendor-chart__heading">

        <h3
          id={`${chartId}-title`}
          className="es-admin-dashboard__panel-title"
        >
          Vendor Verification
        </h3>

        <p className="es-admin-dashboard__panel-description">
          Current Status Snapshot
        </p>

      </div>

      {/* Donut chart */}

      <div className="es-vendor-chart__canvas">

        <svg
          viewBox="0 0 200 180"
          role="img"
          aria-labelledby={`${chartId}-svg-title ${chartId}-svg-desc`}
        >

          <title id={`${chartId}-svg-title`}>
            Distribusi status verifikasi vendor
          </title>

          <desc id={`${chartId}-svg-desc`}>
            {segments
              .map(
                (item) =>
                  `${item.label}: ${item.count} vendor`
              )
              .join(", ")}
          </desc>

          {/* Background ring */}

          <circle
            cx="100"
            cy="90"
            r="70"
            fill="none"
            stroke="#f1f5f9"
            strokeWidth="22"
          />

          {/* Status segments */}

          {segments
            .filter((item) => item.count > 0)
            .map((item) => (
              <circle
                key={item.status}
                cx="100"
                cy="90"
                r="70"
                fill="none"
                stroke={item.color}
                strokeWidth={
                  selectedStatus === item.status
                    ? 27
                    : 22
                }
                strokeOpacity={
                  selectedStatus === null ||
                  selectedStatus === item.status
                    ? 1
                    : 0.25
                }
                pathLength="100"
                strokeDasharray={
                  `${item.percentage} ${100 - item.percentage}`
                }
                strokeDashoffset={-item.offset}
                transform="rotate(-90 100 90)"
                className="es-vendor-chart__segment"
              >
                <title>
                  {item.label}: {item.count} vendor
                </title>
              </circle>
            ))}

          {/* Center value */}

          <text
            x="100"
            y="92"
            textAnchor="middle"
            className="es-vendor-chart__center-value"
          >
            {formatNumber.format(
              selectedItem
                ? selectedItem.count
                : totalVendors
            )}
          </text>

          <text
            x="100"
            y="110"
            textAnchor="middle"
            className="es-vendor-chart__center-label"
          >
            {selectedItem
              ? selectedItem.label
              : "Total Vendors"}
          </text>

        </svg>

      </div>

      {/* Interactive 2 x 2 legend */}

      <div
        className="es-vendor-chart__legend"
        role="group"
        aria-label="Pilih status verifikasi vendor"
      >

        {segments.map((item) => (
          <button
            key={item.status}
            type="button"
            className={
              selectedStatus === item.status
                ? "es-vendor-chart__legend-item es-vendor-chart__legend-item--active"
                : "es-vendor-chart__legend-item"
            }
            aria-pressed={
              selectedStatus === item.status
            }
            onClick={() => handleSelect(item.status)}
          >

            <span
              className="es-vendor-chart__legend-dot"
              style={{
                backgroundColor: item.color,
              }}
              aria-hidden="true"
            />

            <span className="es-vendor-chart__legend-label">
              {item.label}
            </span>

            <strong className="es-vendor-chart__legend-count">
              {formatNumber.format(item.count)}
            </strong>

            <span className="es-vendor-chart__legend-percentage">
              {totalVendors > 0
                ? `${formatPercentage.format(item.percentage)}%`
                : "-"}
            </span>

          </button>
        ))}

      </div>

      {/* Selected status information */}

      <p
        className="es-vendor-chart__selection-detail"
        aria-live="polite"
      >
        {selectedItem
          ? `${selectedItem.label}: ${formatNumber.format(selectedItem.count)} vendor`
          : `${formatNumber.format(totalVendors)} total vendor`}
      </p>

      {/* Pending verification alert */}

      {pendingVendors > 0 && (
        <div className="es-vendor-chart__pending-alert">

          <span
            className="es-vendor-chart__pending-dot"
            aria-hidden="true"
          />

          <span>
            <strong>
              {formatNumber.format(pendingVendors)}
            </strong>
            {" "}Vendors Awaiting Verification
          </span>

        </div>
      )}

      {/* Management navigation */}

      <button
        type="button"
        className="es-vendor-chart__manage-button"
        disabled={typeof onManage !== "function"}
        onClick={() => onManage?.()}
      >
        Manage Vendor Verification
        <span aria-hidden="true">&rarr;</span>
      </button>

    </section>
  );
}
