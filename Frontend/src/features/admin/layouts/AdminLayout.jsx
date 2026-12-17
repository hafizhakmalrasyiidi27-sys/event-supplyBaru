
import React from "react";

import DashboardShell from "../../dashboard-shared/components/DashboardShell.jsx";
import DashboardSidebar from "../../dashboard-shared/components/DashboardSidebar.jsx";
import DashboardHeader from "../../dashboard-shared/components/DashboardHeader.jsx";
import DashboardIcon from "../../dashboard-shared/components/DashboardIcon.jsx";

// Admin navigation configuration
// Reference: BRD Admin & Vendor Center v1.0
// UI routes only, not REST API endpoints.

const adminMenuGroups = [
  {
    id: "overview",
    label: "Overview",
    items: [
      {
        id: "dashboard",
        label: "Dashboard",
        path: "/admin",
        icon: <DashboardIcon name="dashboard" />,
      },
    ],
  },
  {
    id: "management",
    label: "Management",
    items: [
      {
        id: "vendors",
        label: "Vendor Verification",
        path: "/admin/vendors",
        icon: <DashboardIcon name="verification" />,
      },
      {
        id: "users",
        label: "User Management",
        path: "/admin/users",
        icon: <DashboardIcon name="users" />,
      },
      {
        id: "products",
        label: "Product Monitoring",
        path: "/admin/products",
        icon: <DashboardIcon name="products" />,
      },
      {
        id: "orders",
        label: "Order Monitoring",
        path: "/admin/orders",
        icon: <DashboardIcon name="orders" />,
      },
    ],
  },
  {
    id: "reporting",
    label: "Reporting",
    items: [
      {
        id: "audit-logs",
        label: "Audit Logs",
        path: "/admin/audit-logs",
        icon: <DashboardIcon name="audit" />,
      },
      {
        id: "analytics",
        label: "Analytics",
        path: "/admin/analytics",
        icon: <DashboardIcon name="analytics" />,
      },
    ],
  },
];

export default function AdminLayout({
  children,
  user,
  activeItem = "dashboard",
  pageTitle,
  onNavigate,
  onLogout,
}) {
  const menuItems = adminMenuGroups.flatMap(
    (group) => group.items
  );

  const currentMenu = menuItems.find(
    (item) => item.id === activeItem
  );

  const currentPageTitle =
    pageTitle || currentMenu?.label || "Admin Center";

  return (
    <DashboardShell
      sidebar={
        <DashboardSidebar
          centerName="Admin Center"
          menuGroups={adminMenuGroups}
          activeItem={activeItem}
          onNavigate={onNavigate}
          onLogout={onLogout}
        />
      }
      header={
        <DashboardHeader
          centerName="Admin Center"
          pageTitle={currentPageTitle}
          user={user}
        />
      }
    >
      {children}
    </DashboardShell>
  );
}
