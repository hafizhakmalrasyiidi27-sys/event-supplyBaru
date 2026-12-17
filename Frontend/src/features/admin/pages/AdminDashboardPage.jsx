import React from "react";

import AdminStatCard from "../components/AdminStatCard.jsx";
import OrderIntakeChart from "../components/OrderIntakeChart.jsx";
import VendorVerificationChart from "../components/VendorVerificationChart.jsx";
import OrderStatusChart from "../components/OrderStatusChart.jsx";
import RecentActivities from "../components/RecentActivities.jsx";

import DashboardIcon from "../../dashboard-shared/components/DashboardIcon.jsx";
import DashboardHero from "../../dashboard-shared/components/DashboardHero.jsx";
import DashboardState from "../../dashboard-shared/components/DashboardState.jsx";

import "../styles/adminDashboard.css";
import "../styles/adminVisualRefinement.css";

const formatNumber = new Intl.NumberFormat("id-ID");

export default function AdminDashboardPage({
  data,
  onManageVendors,
  onNavigate,
  periodControls,
  orderStatusScopeLabel,
  loading = false,
  error = null,
  onRetry,
}) {

  if (loading) {
    return <DashboardState status="loading" />;
  }

  if (error) {
    return (
      <DashboardState
        status="error"
        onRetry={onRetry}
      />
    );
  }

  if (!data || !data.summary) {
    return <DashboardState status="empty" />;
  }

  const {
    summary,
    isMock,
    dataMode,
    transactionTrend,
    reportingPeriod,
    vendorVerification,
    orderStatus,
    recentActivities,
  } = data;

  const statistics = [
    {
      id: "users",
      title: "Total Users",
      value: summary.totalUsers,
      description: "Pengguna terdaftar",
      icon: "users",
    },
    {
      id: "vendors",
      title: "Total Vendors",
      value: summary.totalVendors,
      description: "Seluruh vendor terdaftar",
      icon: "store",
    },
    {
      id: "products",
      title: "Active Listings",
      value: summary.activeListings,
      description: "Produk dan layanan aktif",
      icon: "products",
    },
    {
      id: "orders",
      title: "Total Orders",
      value: summary.totalOrders,
      description: "Seluruh pesanan",
      icon: "orders",
    },
  ];

  return (
    <section
      className="es-admin-dashboard"
      aria-label="Admin Dashboard Overview"
    >

      {/* DEMO DATA INDICATOR */}

      {(isMock || dataMode === "MOCK") && (
        <div
          className="es-admin-dashboard__demo-banner"
          role="status"
        >
          <strong>DEMO DATA</strong>

          <span>
            Data simulasi untuk pengembangan.
          </span>
        </div>
      )}

      {/* ROW 1 - HERO AND STATISTICS */}

      <section
        className="es-admin-dashboard__overview-grid"
        aria-label="Platform overview"
      >

        <DashboardHero
          eyebrow="EVENT SUPPLY PLATFORM"
          title={"Event Procurement\nCommand Center."}
          description="Manage vendors, listings and orders in one integrated workspace."
        />

        <section
          className="es-admin-dashboard__statistics"
          aria-label="Platform statistics"
        >

          {statistics.map((item) => (
            <div
              key={item.id}
              className={
                `es-admin-dashboard__stat-slot es-admin-dashboard__stat-slot--${item.id}`
              }
            >

              <AdminStatCard
                title={item.title}
                value={
                  Number.isFinite(item.value)
                    ? formatNumber.format(item.value)
                    : "-"
                }
                description={item.description}
                icon={
                  <DashboardIcon
                    name={item.icon}
                    size={22}
                  />
                }
                onClick={onNavigate
                  ? ()=>onNavigate("/admin/"+item.id)
                  : undefined}
                variant="blue"
              />

            </div>
          ))}

        </section>

      </section>

      {/* ROW 2 - MARKETPLACE ANALYTICS */}

      <section
        className="es-admin-dashboard__analytics-grid"
        aria-label="Marketplace analytics"
      >

        <OrderIntakeChart
          data={transactionTrend}
          period={reportingPeriod}
          periodControls={periodControls}
        />

        <VendorVerificationChart
          data={vendorVerification}
          onManage={onManageVendors}
        />

      </section>

      {/* ROW 3 - OPERATIONAL OVERVIEW */}

      <section
        className="es-admin-dashboard__details-grid"
        aria-label="Operational overview"
      >

        <OrderStatusChart
          data={orderStatus}
          scopeLabel={orderStatusScopeLabel}
        />

        <RecentActivities
          data={recentActivities}
        />

      </section>

    </section>
  );
}
