/**
 * Event Supply - Vendor Profile Data Source
 * Feature: V02
 *
 * Explicit mode selection.
 * Never silently fall back to mock data.
 */

import {
  createMockVendorProfileAdapter,
} from "./mockVendorProfileAdapter.js";

export const VENDOR_PROFILE_DATA_MODE =
  Object.freeze({
    MOCK: "MOCK",
    API: "API",
  });

export function createVendorProfileDataSource({
  mode,
  ...options
} = {}) {
  switch (mode) {
    case VENDOR_PROFILE_DATA_MODE.MOCK:
      return createMockVendorProfileAdapter(
        options
      );

    case VENDOR_PROFILE_DATA_MODE.API:
      throw new Error(
        "Vendor Profile API integration is not available."
      );

    default:
      throw new Error(
        "An explicit vendor profile data mode is required."
      );
  }
}
