/**
 * Event Supply - Admin Vendor Verification Page
 * Feature: A02
 */

import React from "react";
import VendorVerificationDetail from "../components/VendorVerificationDetail.jsx";

import {
  ManagementPageHeader,
  ManagementSummaryCard,
} from "../../dashboard-shared/components/ManagementComponents.jsx";

import VendorVerificationDirectory
  from "../components/VendorVerificationDirectory.jsx";

import {
  useVendorVerification,
} from "../hooks/useVendorVerification.js";

import "../styles/vendorVerification.css";
import "../styles/vendorVerificationDirectory.css";

const SUMMARY_CONFIG = [
  {
    key: "ALL",
    valueKey: "total",
    title: "Total Vendors",
    description: "All registered vendors",
    icon: "store",
    tone: "blue",
  },
  {
    key: "PENDING",
    valueKey: "PENDING",
    title: "Pending",
    description: "Awaiting verification",
    icon: "audit",
    tone: "warning",
  },
  {
    key: "VERIFIED",
    valueKey: "VERIFIED",
    title: "Verified",
    description: "Verified stores",
    icon: "verification",
    tone: "success",
  },
  {
    key: "REJECTED",
    valueKey: "REJECTED",
    title: "Rejected",
    description: "Requires correction",
    icon: "quotation",
    tone: "danger",
  },
  {
    key: "SUSPENDED",
    valueKey: "SUSPENDED",
    title: "Suspended",
    description: "Verification suspended",
    icon: "store",
    tone: "neutral",
  },
];

export default function VendorVerificationPage({
  dataSource,
}) {
  const verification =
    useVendorVerification(dataSource);

  const {
    summary,
    query,
    isMock,
    setVerificationStatus,
  } = verification;

  return (
    <div className="es-vendor-verification">

      <ManagementPageHeader
        eyebrow="Admin Center / Vendor Management"
        title="Vendor Verification"
        description="Review vendor applications, inspect verification evidence and manage vendor verification status."
        icon="verification"
        isMock={isMock}
      />

      {isMock && (
        <div
          className="es-vendor-verification__demo"
          role="note"
        >
          <strong>DEMO MODE</strong>
          <span>
            Data vendor merupakan simulasi.
            Perubahan belum tersimpan pada server.
          </span>
        </div>
      )}

      <section
        className="es-vendor-verification__summary"
        aria-label="Vendor verification summary"
      >
        {SUMMARY_CONFIG.map(config => (
          <ManagementSummaryCard
            key={config.key}
            title={config.title}
            value={summary?.[config.valueKey] ?? "-"}
            description={config.description}
            icon={config.icon}
            tone={config.tone}
            selected={
              query.verificationStatus === config.key
            }
            disabled={!summary}
            onClick={() =>
              setVerificationStatus(config.key)
            }
          />
        ))}
      </section>

      <VendorVerificationDetail
        verification={verification}
      />

      <VendorVerificationDirectory
        verification={verification}
      />

    </div>
  );
}
