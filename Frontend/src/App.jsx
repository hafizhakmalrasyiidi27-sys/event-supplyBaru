import { Routes, Route, Navigate, Outlet, useNavigate, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './auth/authprovider.jsx';
import ProtectedRoute from './auth/protectedroute.jsx';
import Login from './auth/login.jsx';
import Register from './auth/register.jsx';
import { getRoleHomePath } from './auth/roleRoutes.js';
import AdminLayout from './features/admin/layouts/AdminLayout.jsx';
import VendorLayout from './features/vendor/layouts/VendorLayout.jsx';
import MarketplaceHome from './features/marketplace/pages/MarketplaceHome.jsx';
import {
  MarketplaceNavigation, ProcurementDetail, ProcurementDirectory, ProductDetail, PublicVendor,
} from './features/marketplace/pages/MarketplaceWorkflow.jsx';
import { OrderDetail, OrderDirectory, VendorReviews } from './features/dashboard-shared/OrderWorkspace.jsx';
import { AdminActivity, AdminDetail, AdminDirectory, VendorProfile } from './features/dashboard-shared/ManagementWorkspace.jsx';
import ProductManagement from './features/dashboard-shared/products/ProductManagement.jsx';
import { createProductApiAdapter } from './features/dashboard-shared/products/cp10ApiAdapter.js';
import { AdminOverview, Analytics, VendorOverview } from './features/dashboard-shared/reporting/ReportingPages.jsx';
import { createOverviewApiAdapter } from './features/dashboard-shared/reporting/b05ApiAdapter.js';
import { dashboardTransport } from './api/workspace.js';

function RoleHomeRedirect() {
  const { user, loading } = useAuth();
  if (loading) return <p>Memeriksa sesi login...</p>;
  return <Navigate to={getRoleHomePath(user?.role)} replace />;
}

const overviewAdapters = {};
const productAdapters = {};
for (const role of ['ADMIN', 'VENDOR']) {
  const options = { role, mode: 'API', transport: dashboardTransport, runtimeReady: true };
  overviewAdapters[role] = createOverviewApiAdapter(options);
  productAdapters[role] = createProductApiAdapter({
    ...options, productPersistenceReady: true, marketplaceVisibilityReady: true,
    productPublicationReady: true, productModerationReady: true, inventoryMutationReady: true,
  });
}

function Reporting({ role, analytics = false }) {
  const navigate = useNavigate();
  const Page = analytics ? Analytics : role === 'ADMIN' ? AdminOverview : VendorOverview;
  return <Page adapter={overviewAdapters[role]} role={role} onNavigate={navigate} />;
}

// ADMIN DASHBOARD LAYOUT
function AdminDashboardLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const menuItems = {
    "/admin": "dashboard",
    "/admin/vendors": "vendors",
    "/admin/users": "users",
    "/admin/products": "products",
    "/admin/orders": "orders",
    "/admin/audit-logs": "audit-logs",
    "/admin/analytics": "analytics",
  };

  const pageTitles = {
    dashboard: "Dashboard",
    vendors: "Vendor Verification",
    users: "User Management",
    products: "Product Monitoring",
    orders: "Order Monitoring",
    "audit-logs": "Audit Logs",
    analytics: "Analytics",
  };

  const activeItem = menuItems[location.pathname.split('/').slice(0, 3).join('/')] || "dashboard";

  async function handleLogout() {
    try {
      await logout();
    } catch (error) {
      alert(error.message || "Logout gagal. Silakan coba lagi.");
    }
  }

  return (
    <AdminLayout
      user={user}
      activeItem={activeItem}
      pageTitle={pageTitles[activeItem]}
      onNavigate={(item) => navigate(item.path)}
      onLogout={handleLogout}
    >
      <Outlet />
    </AdminLayout>
  );
}

// VENDOR DASHBOARD LAYOUT
function VendorDashboardLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const menuItems = {
    "/vendor": "dashboard",
    "/vendor/profile": "profile",
    "/vendor/products": "products",
    "/vendor/orders": "orders",
    "/vendor/rfq": "rfq",
    "/vendor/reviews": "reviews",
    "/vendor/analytics": "analytics",
  };

  const pageTitles = {
    dashboard: "Dashboard",
    profile: "Store Profile",
    products: "Products",
    orders: "Orders",
    rfq: "RFQ & Quotations",
    reviews: "Reviews",
    analytics: "Sales Analytics",
  };

  const activeItem = menuItems[location.pathname.split('/').slice(0, 3).join('/')] || "dashboard";

  async function handleLogout() {
    try {
      await logout();
    } catch (error) {
      alert(error.message || "Logout gagal. Silakan coba lagi.");
    }
  }

  return (
    <VendorLayout
      user={user}
      activeItem={activeItem}
      pageTitle={pageTitles[activeItem]}
      onNavigate={(item) => navigate(item.path)}
      onLogout={handleLogout}
    >
      <Outlet />
    </VendorLayout>
  );
}

function AppRoutes() {
  const { user } = useAuth();
  return <Routes key={user ? `${user.role}:${user.id}` : 'guest'}>
    <Route path="/" element={<RoleHomeRedirect />} />
    <Route path="/login" element={<Login />} />
    <Route path="/register" element={<Register />} />
    <Route element={<ProtectedRoute allowedRoles={['STUDENT']} />}>
      <Route path="/marketplace" element={<MarketplaceNavigation />}>
        <Route index element={<MarketplaceHome />} />
        <Route path="products/:productId" element={<ProductDetail />} />
        <Route path="vendors/:vendorId" element={<PublicVendor />} />
        <Route path="procurement" element={<ProcurementDirectory />} />
        <Route path="procurement/:listId" element={<ProcurementDetail />} />
        <Route path="orders" element={<OrderDirectory role="STUDENT" />} />
        <Route path="orders/:orderId" element={<OrderDetail role="STUDENT" />} />
      </Route>
    </Route>
    <Route element={<ProtectedRoute allowedRoles={['ADMIN']} />}>
      <Route path="/admin" element={<AdminDashboardLayout />}>
        <Route index element={<Reporting role="ADMIN" />} />
        <Route path="vendors" element={<AdminDirectory key="vendors" type="vendors" />} />
        <Route path="vendors/:id" element={<AdminDetail type="vendors" />} />
        <Route path="users" element={<AdminDirectory key="users" type="users" />} />
        <Route path="users/:id" element={<AdminDetail type="users" />} />
        <Route path="products" element={<ProductManagement adapter={productAdapters.ADMIN} admin />} />
        <Route path="orders" element={<OrderDirectory role="ADMIN" />} />
        <Route path="orders/:orderId" element={<OrderDetail role="ADMIN" />} />
        <Route path="audit-logs" element={<AdminActivity />} />
        <Route path="analytics" element={<Reporting role="ADMIN" analytics />} />
      </Route>
    </Route>
    <Route element={<ProtectedRoute allowedRoles={['VENDOR']} />}>
      <Route path="/vendor" element={<VendorDashboardLayout />}>
        <Route index element={<Reporting role="VENDOR" />} />
        <Route path="profile" element={<VendorProfile />} />
        <Route path="products" element={<ProductManagement adapter={productAdapters.VENDOR} />} />
        <Route path="orders" element={<OrderDirectory role="VENDOR" />} />
        <Route path="orders/:orderId" element={<OrderDetail role="VENDOR" />} />
        <Route path="rfq" element={<OrderDirectory key="rfq" role="VENDOR" rfq />} />
        <Route path="reviews" element={<VendorReviews />} />
        <Route path="analytics" element={<Reporting role="VENDOR" analytics />} />
      </Route>
    </Route>
    <Route path="*" element={<RoleHomeRedirect />} />
  </Routes>;
}

export default function App() {
  return <AuthProvider><AppRoutes /></AuthProvider>;
}
