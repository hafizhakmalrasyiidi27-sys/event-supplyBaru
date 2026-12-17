
// Event Supply - Admin Dashboard Mock Data
// Reference: BRD Admin & Vendor Center v1.0 - A01
// All data is fictional and intended for UI development.
// This is NOT the final REST API contract.

export const adminDashboardMock = {
  isMock: true,
  dataMode: "MOCK",

  // Current platform snapshot
  summary: {
    totalUsers: 1250,
    totalVendors: 48,
    activeListings: 280,
    totalOrders: 187,
    pendingVendorVerifications: 8,
  },

  // Vendor verification distribution
  vendorVerification: [
    { status: "PENDING", count: 8 },
    { status: "VERIFIED", count: 35 },
    { status: "REJECTED", count: 3 },
    { status: "SUSPENDED", count: 2 },
  ],

  // Current order status distribution
  orderStatus: [
    { status: "WAITING_QUOTE", count: 12 },
    { status: "PENDING", count: 25 },
    { status: "CONFIRMED", count: 20 },
    { status: "PROCESSING", count: 18 },
    { status: "COMPLETED", count: 100 },
    { status: "REJECTED", count: 5 },
    { status: "CANCELLED", count: 7 },
  ],

  // Reporting period for order intake
  reportingPeriod: {
    startDate: "2026-07-01",
    endDate: "2026-12-15",
    timezone: "Asia/Jakarta",
    metric: "ORDER_INTAKE",
  },

  // Orders grouped by creation month
  transactionTrend: [
    { month: "Jul", total: 15 },
    { month: "Aug", total: 22 },
    { month: "Sep", total: 28 },
    { month: "Oct", total: 34 },
    { month: "Nov", total: 40 },
    { month: "Dec", total: 48 },
  ],

  // Fictional recent platform activities
  recentActivities: [
    {
      id: "mock-001",
      title: "Pengajuan verifikasi vendor",
      description: "Vendor Demo A mengajukan verifikasi.",
      timestamp: "2026-12-15T10:00:00Z",
    },
    {
      id: "mock-002",
      title: "Pengguna baru",
      description: "Pengguna Demo B berhasil terdaftar.",
      timestamp: "2026-12-15T09:45:00Z",
    },
    {
      id: "mock-003",
      title: "Pesanan baru",
      description: "Pesanan simulasi berhasil dibuat.",
      timestamp: "2026-12-15T09:10:00Z",
    },
  ],
};
