import React, { useId, useState } from "react";
import "../styles/orderIntakeChart.css";

const formatNumber = new Intl.NumberFormat("id-ID");

const monthKeys = [
  "Jan", "Feb", "Mar", "Apr",
  "May", "Jun", "Jul", "Aug",
  "Sep", "Oct", "Nov", "Dec",
];

const monthLabels = {
  Jan: "Jan",
  Feb: "Feb",
  Mar: "Mar",
  Apr: "Apr",
  May: "Mei",
  Jun: "Jun",
  Jul: "Jul",
  Aug: "Agu",
  Sep: "Sep",
  Oct: "Okt",
  Nov: "Nov",
  Dec: "Des",
};

// ==========================================
// DATE VALIDATION AND FORMATTING
// ==========================================

function parseDate(value) {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value)
  ) {
    return null;
  }

  const date = new Date(`${value}T00:00:00Z`);

  if (
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  ) {
    return null;
  }

  return date;
}

function formatPeriodDateRange(startDate, endDate) {
  if (!startDate || !endDate) {
    return "Periode belum tersedia";
  }

  const start = parseDate(startDate);
  const end = parseDate(endDate);

  if (!start || !end || start > end) {
    return "Periode tidak valid";
  }

  const sameYear =
    start.getUTCFullYear() === end.getUTCFullYear();

  const shortFormatter = new Intl.DateTimeFormat(
    "id-ID",
    {
      day: "numeric",
      month: "short",
      timeZone: "UTC",
    }
  );

  const fullFormatter = new Intl.DateTimeFormat(
    "id-ID",
    {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    }
  );

  const startLabel = sameYear
    ? shortFormatter.format(start)
    : fullFormatter.format(start);

  const endLabel = fullFormatter.format(end);

  return `${startLabel} \u2013 ${endLabel}`;
}

// ==========================================
// PERIOD FILTER VALIDATION
// ==========================================

function canFilterMonthlyData(data, period) {
  const start = parseDate(period?.startDate);
  const end = parseDate(period?.endDate);

  if (
    !start ||
    !end ||
    start > end ||
    start.getUTCDate() !== 1
  ) {
    return false;
  }

  const monthCount =
    (end.getUTCFullYear() -
      start.getUTCFullYear()) * 12 +
    end.getUTCMonth() -
    start.getUTCMonth() + 1;

  if (data.length !== monthCount) {
    return false;
  }

  return data.every((item, index) => {
    const monthIndex =
      (start.getUTCMonth() + index) % 12;

    return item.month === monthKeys[monthIndex];
  });
}

// ==========================================
// FILTER MONTHLY REPORT
// ==========================================

function filterReport(data, period, filter) {
  if (
    filter === "all" ||
    !canFilterMonthlyData(data, period)
  ) {
    return { data, period };
  }

  const requestedMonths =
    filter === "last3" ? 3 : 1;

  const monthCount = Math.min(
    requestedMonths,
    data.length
  );

  const filteredData = data.slice(-monthCount);

  const end = parseDate(period.endDate);

  const start = new Date(
    Date.UTC(
      end.getUTCFullYear(),
      end.getUTCMonth() - monthCount + 1,
      1
    )
  );

  return {
    data: filteredData,
    period: {
      ...period,
      startDate: start.toISOString().slice(0, 10),
    },
  };
}

// ==========================================
// MAIN ORDER INTAKE COMPONENT
// ==========================================

export default function OrderIntakeChart({
  data = [],
  period,
  periodControls,
}) {
  const chartId = useId();

  const [selectedFilter, setSelectedFilter] =
    useState("all");

  const [selectedIndex, setSelectedIndex] =
    useState(null);

  if (data === null) {
    return (
      <section className="es-admin-dashboard__panel">
        <h3 className="es-admin-dashboard__panel-title">
          Order Intake Trend
        </h3>
        <p role="status">Tren bulanan tidak tersedia pada kontrak API ini.</p>
        {periodControls}
      </section>
    );
  }

  // Validate original data.

  const validData =
    Array.isArray(data) &&
    data.every(
      (item) =>
        typeof item?.month === "string" &&
        Number.isSafeInteger(item?.total) &&
        item.total >= 0
    );

  if (!validData) {
    return (
      <section className="es-admin-dashboard__panel">
        <h3 className="es-admin-dashboard__panel-title">
          Order Intake Trend
        </h3>

        <p role="alert">
          Data grafik tidak valid.
        </p>
        {periodControls}
      </section>
    );
  }

  if (data.length === 0) {
    return (
      <section className="es-admin-dashboard__panel">
        <h3 className="es-admin-dashboard__panel-title">
          Order Intake Trend
        </h3>

        <p role="status">
          Belum ada data pesanan pada periode ini.
        </p>
        {periodControls}
      </section>
    );
  }

  // Determine whether monthly filtering is available.

  const filterAvailable =
    canFilterMonthlyData(data, period);

  const activeFilter = filterAvailable
    ? selectedFilter
    : "all";

  const filteredReport = filterReport(
    data,
    period,
    activeFilter
  );

  const chartData = filteredReport.data;
  const chartPeriod = filteredReport.period;

  function handleFilterChange(event) {
    setSelectedFilter(event.target.value);

    // Reset selected month to latest available month.
    setSelectedIndex(null);
  }

  // Calculate filtered total.

  const totalOrders = chartData.reduce(
    (sum, item) => sum + item.total,
    0
  );

  // Keep a consistent vertical scale across filters.

  const highestValue = Math.max(
    ...data.map((item) => item.total),
    1
  );

  const tickStep = Math.max(
    1,
    Math.ceil(highestValue / 5)
  );

  const maxValue = tickStep * 5;

  const chartWidth = 560;
  const chartHeight = 250;

  const leftPadding = 50;
  const rightPadding = 16;
  const topPadding = 24;
  const bottomPadding = 36;

  const plotWidth =
    chartWidth - leftPadding - rightPadding;

  const plotHeight =
    chartHeight - topPadding - bottomPadding;

  const bottom =
    topPadding + plotHeight;

  const slotWidth =
    plotWidth / chartData.length;

  const barWidth = Math.min(
    slotWidth * 0.56,
    48
  );

  const ticks = Array.from(
    { length: 6 },
    (_, index) => index * tickStep
  );

  const activeIndex =
    selectedIndex !== null &&
    selectedIndex < chartData.length
      ? selectedIndex
      : chartData.length - 1;

  const activeMonth = chartData[activeIndex];

  return (
    <section
      className="es-admin-dashboard__panel es-order-chart"
      aria-labelledby={`${chartId}-title`}
    >

      {/* Panel heading */}

      <div className="es-order-chart__heading">

        <div>
          <h3
            id={`${chartId}-title`}
            className="es-admin-dashboard__panel-title"
          >
            Order Intake Trend
          </h3>

          <p className="es-admin-dashboard__panel-description">
            Perkembangan jumlah pesanan masuk.
          </p>
        </div>

        {/* Reporting period filter */}

        <div className="es-order-chart__period-controls">

          <select
            className="es-order-chart__period-select"
            aria-label="Pilih periode laporan pesanan"
            value={activeFilter}
            onChange={handleFilterChange}
            disabled={!filterAvailable}
          >
            <option value="all">
              Seluruh rentang terpilih
            </option>

            {chartData && data.length >= 3 && (
              <option value="last3">
                3 bulan terakhir
              </option>
            )}

            {data.length > 1 && (
              <option value="last1">
                Bulan terakhir
              </option>
            )}
          </select>

          <span
            className="es-order-chart__period"
            aria-live="polite"
          >
            {formatPeriodDateRange(
              chartPeriod?.startDate,
              chartPeriod?.endDate
            )}
          </span>

          {!filterAvailable && (
            <span className="es-order-chart__filter-note">
              Filter periode belum tersedia.
            </span>
          )}

        </div>

      </div>

      {periodControls && (
        <div className="r05-chart-period">
          {periodControls}
        </div>
      )}
      {/* Total orders in selected reporting period */}

      <div
        className="es-order-chart__summary"
        aria-live="polite"
      >
        <span>Total Orders in Period</span>

        <strong>
          {formatNumber.format(totalOrders)}
        </strong>
      </div>

      {/* SVG bar chart */}

      <div className="es-order-chart__canvas">

        <svg
          viewBox={`0 0 ${chartWidth} ${chartHeight}`}
          role="img"
          aria-labelledby={`${chartId}-svg-title ${chartId}-svg-description`}
        >
          <title id={`${chartId}-svg-title`}>
            Grafik jumlah pesanan bulanan
          </title>

          <desc id={`${chartId}-svg-description`}>
            {chartData
              .map(
                (item) =>
                  `${monthLabels[item.month] || item.month}: ${item.total} pesanan`
              )
              .join(", ")}
          </desc>

          {/* Horizontal grid lines */}

          {ticks.map((tick) => {
            const y =
              bottom -
              (tick / maxValue) * plotHeight;

            return (
              <g key={tick}>

                <line
                  x1={leftPadding}
                  y1={y}
                  x2={chartWidth - rightPadding}
                  y2={y}
                  className="es-order-chart__grid-line"
                />

                <text
                  x={leftPadding - 10}
                  y={y + 4}
                  textAnchor="end"
                  className="es-order-chart__axis-label"
                >
                  {formatNumber.format(tick)}
                </text>

              </g>
            );
          })}

          {/* Monthly bars */}

          {chartData.map((item, index) => {
            const barHeight =
              (item.total / maxValue) * plotHeight;

            const x =
              leftPadding +
              index * slotWidth +
              (slotWidth - barWidth) / 2;

            const y = bottom - barHeight;

            const isActive =
              index === activeIndex;

            return (
              <g key={`${item.month}-${index}`}>

                <rect
                  x={x}
                  y={topPadding}
                  width={barWidth}
                  height={plotHeight}
                  rx="5"
                  className="es-order-chart__bar-track"
                />

                <rect
                  x={x}
                  y={y}
                  width={barWidth}
                  height={barHeight}
                  rx="5"
                  className={
                    isActive
                      ? "es-order-chart__bar es-order-chart__bar--active"
                      : "es-order-chart__bar"
                  }
                >
                  <title>
                    {monthLabels[item.month] || item.month}: {item.total} pesanan
                  </title>
                </rect>

                <text
                  x={x + barWidth / 2}
                  y={y - 9}
                  textAnchor="middle"
                  className="es-order-chart__bar-label"
                >
                  {formatNumber.format(item.total)}
                </text>

                <text
                  x={x + barWidth / 2}
                  y={bottom + 23}
                  textAnchor="middle"
                  className="es-order-chart__axis-label"
                >
                  {monthLabels[item.month] || item.month}
                </text>

              </g>
            );
          })}

        </svg>

      </div>

      {/* Accessible month selection */}

      <div
        className="es-order-chart__month-selector"
        style={{
          "--es-visible-months": Math.min(
            chartData.length,
            6
          ),
        }}
        role="group"
        aria-label="Pilih bulan untuk melihat jumlah pesanan"
      >

        {chartData.map((item, index) => (
          <button
            key={`${item.month}-${index}`}
            type="button"
            className={
              index === activeIndex
                ? "es-order-chart__month es-order-chart__month--active"
                : "es-order-chart__month"
            }
            aria-pressed={index === activeIndex}
            onClick={() => setSelectedIndex(index)}
          >
            {monthLabels[item.month] || item.month}
          </button>
        ))}

      </div>

      {/* Selected month information */}

      <div
        className="es-order-chart__selected-detail"
        aria-live="polite"
      >
        <span>
          Pesanan bulan{" "}
          {monthLabels[activeMonth.month] ||
            activeMonth.month}
        </span>

        <strong>
          {formatNumber.format(activeMonth.total)} pesanan
        </strong>
      </div>

      {/* Chart legend */}

      <div className="es-order-chart__legend">

        <span
          className="es-order-chart__legend-dot"
          aria-hidden="true"
        />

        <span>
          Pesanan berdasarkan waktu pembuatan
        </span>

      </div>

    </section>
  );
}
