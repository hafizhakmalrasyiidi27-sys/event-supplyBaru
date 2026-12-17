
import React from "react";

import DashboardShell from "../../dashboard-shared/components/DashboardShell.jsx";
import DashboardSidebar from "../../dashboard-shared/components/DashboardSidebar.jsx";
import DashboardHeader from "../../dashboard-shared/components/DashboardHeader.jsx";
import DashboardIcon from "../../dashboard-shared/components/DashboardIcon.jsx";

// Vendor navigation configuration
// Reference: BRD Admin & Vendor Center v1.0
// UI routes only, not REST API endpoints.

const vendorMenuGroups = [
  {
    id: "overview",
    label: "Overview",
    items: [
      {
        id: "dashboard",
        label: "Dashboard",
        path: "/vendor",
        icon: <DashboardIcon name="dashboard" />,
      },
    ],
  },
  {
    id: "management",
    label: "Store Management",
    items: [
      {
        id: "profile",
        label: "Store Profile",
        path: "/vendor/profile",
        icon: <DashboardIcon name="store" />,
      },
      {
        id: "products",
        label: "Products",
        path: "/vendor/products",
        icon: <DashboardIcon name="products" />,
      },
    ],
  },
  {
    id: "transactions",
    label: "Transactions",
    items: [
      {
        id: "orders",
        label: "Orders",
        path: "/vendor/orders",
        icon: <DashboardIcon name="orders" />,
      },
      {
        id: "rfq",
        label: "RFQ & Quotations",
        path: "/vendor/rfq",
        icon: <DashboardIcon name="quotation" />,
      },
    ],
  },
  {
    id: "performance",
    label: "Performance",
    items: [
      {
        id: "reviews",
        label: "Reviews",
        path: "/vendor/reviews",
        icon: <DashboardIcon name="reviews" />,
      },
      {
        id: "analytics",
        label: "Sales Analytics",
        path: "/vendor/analytics",
        icon: <DashboardIcon name="analytics" />,
      },
    ],
  },
];

export default function VendorLayout({
  children,
  user,
  activeItem = "dashboard",
  pageTitle,
  onNavigate,
  onLogout,
}) {
  const menuItems = vendorMenuGroups.flatMap(
    (group) => group.items
  );

  const currentMenu = menuItems.find(
    (item) => item.id === activeItem
  );

  const currentPageTitle =
    pageTitle || currentMenu?.label || "Vendor Center";

  return (
    <DashboardShell
      sidebar={
        <DashboardSidebar
          centerName="Vendor Center"
          menuGroups={vendorMenuGroups}
          activeItem={activeItem}
          onNavigate={onNavigate}
          onLogout={onLogout}
        />
      }
      header={
        <DashboardHeader
          centerName="Vendor Center"
          pageTitle={currentPageTitle}
          user={user}
        />
      }
    >
      {children}
    </DashboardShell>
  );
}
