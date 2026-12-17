import {
  createMockUserManagementAdapter,
} from "./mockUserManagementAdapter.js";

export function createUserManagementDataSource({
  mode,
  actor,
  repository,
  latencyMs = 150,
} = {}) {
  if (mode === "MOCK") {
    return createMockUserManagementAdapter({
      actor,
      repository,
      latencyMs,
    });
  }

  if (mode === "API") {
    const error = new Error(
      "User Management API integration is not available."
    );

    error.code = "API_NOT_AVAILABLE";

    throw error;
  }

  const error = new Error(
    "An explicit user management data mode is required."
  );

  error.code = "INVALID_DATA_MODE";

  throw error;
}
