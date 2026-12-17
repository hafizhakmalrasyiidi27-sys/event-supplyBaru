
import {
  createContext,
  useContext,
  useMemo,
} from "react";

import { useAuth } from "../../auth/authprovider.jsx";

import {
  userManagementMock,
} from "../admin/mocks/userManagementMock.js";

import {
  vendorVerificationMock,
} from "../admin/mocks/vendorVerificationMock.js";

import {
  createMockDashboardIntegration,
} from "./data/mockDashboardIntegration.js";

import {
  createUserManagementDataSource,
} from "../admin/data/userManagementDataSource.js";

import {
  createVendorVerificationDataSource,
} from "../admin/data/vendorVerificationDataSource.js";

import {
  createVendorProfileDataSource,
} from "../vendor/data/vendorProfileDataSource.js";

const DashboardDataContext = createContext(null);

// One shared MOCK integration for the whole running app.
// Admin and Vendor sessions use the same repositories.
const sharedIntegration = createMockDashboardIntegration({
  initialUsers: userManagementMock.users,
  initialVendors: vendorVerificationMock.vendors,
});

function createDashboardData(user) {
  if (!user || !["ADMIN", "VENDOR"].includes(user.role)) {
    return null;
  }

  // Create a separate MOCK identity for the authenticated user.
  // This does not replace or modify the real authentication user.
  const mockUser = {
    id: `AUTH-${user.role}-${user.id}`,
    name: user.name,
    email: `auth-${user.role.toLowerCase()}-${user.id}@event-supply.demo`,
    role: user.role,
    accountStatus: "ACTIVE",
    createdAt: null,
    lastLoginAt: null,
    updatedAt: null,
    version: 0,
    isMock: true,
  };

  // Register the identity in the shared repository.
  // Existing identities are reused on subsequent logins.
  sharedIntegration.ensureMockUser(mockUser);

  if (user.role === "ADMIN") {
    const workspace = sharedIntegration.openAdminWorkspace(
      mockUser.id
    );

    return {
      mode: "MOCK",

      userManagementDataSource:
        createUserManagementDataSource({
          mode: "MOCK",
          actor: workspace.actor,
          repository: workspace.userRepository,
        }),

      vendorVerificationDataSource:
        createVendorVerificationDataSource({
          mode: "MOCK",
          actor: workspace.actor,
          repository: workspace.vendorRepository,
        }),

      vendorProfileDataSource: null,
    };
  }

  const session = sharedIntegration.openVendorSession(
    mockUser.id
  );

  return {
    mode: "MOCK",

    userManagementDataSource: null,
    vendorVerificationDataSource: null,

    vendorProfileDataSource:
      createVendorProfileDataSource({
        mode: "MOCK",
        actor: session.actor,
        repository: session.repository,
      }),
  };
}

export function DashboardDataProvider({ children }) {
  const { user } = useAuth();

  const dataSources = useMemo(
    () => createDashboardData(user),
    [user]
  );

  return (
    <DashboardDataContext.Provider value={dataSources}>
      {children}
    </DashboardDataContext.Provider>
  );
}

export function useDashboardData() {
  return useContext(DashboardDataContext);
}
