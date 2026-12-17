/**
 * Event Supply - Vendor Verification Data Source
 * Feature: A02
 *
 * Explicit data mode selection.
 * Real API integration requires the official contract.
 * Never fall back silently to mock data.
 */

import {
  createMockVendorVerificationAdapter,
} from "./mockVendorVerificationAdapter.js";

export const VERIFICATION_DATA_MODE =
  Object.freeze({
    MOCK: "MOCK",
    API: "API",
  });

export function createVendorVerificationDataSource({
  mode,
  ...options
} = {}) {
  switch (mode) {
    case VERIFICATION_DATA_MODE.MOCK:
      return createMockVendorVerificationAdapter(
        options
      );

    case VERIFICATION_DATA_MODE.API:
      throw new Error(
        "Vendor Verification API integration is not available."
      );

    default:
      throw new Error(
        "An explicit vendor verification data mode is required."
      );
  }
}
