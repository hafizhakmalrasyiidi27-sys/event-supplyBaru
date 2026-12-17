import React, { useState } from "react";

import DashboardIcon from "../../dashboard-shared/components/DashboardIcon.jsx";

import {
  ManagementPageHeader,
  ManagementState,
  ManagementStatusBadge,
} from "../../dashboard-shared/components/ManagementComponents.jsx";

import {
  useVendorProfile,
} from "../hooks/useVendorProfile.js";

import VerificationSubmissionModal from "../components/VerificationSubmissionModal.jsx";

import {
  PROFILE_ACTION,
} from "../domain/vendorProfileRules.js";
import StoreProfileEditModal from "../components/StoreProfileEditModal.jsx";
import StoreInformation from "../components/StoreInformation.jsx";
import VerificationProgress from "../components/VerificationProgress.jsx";
import VendorBusinessEligibility from "../components/VendorBusinessEligibility.jsx";
import VendorVerificationHistory from "../components/VendorVerificationHistory.jsx";

import "../styles/vendorStoreProfile.css";

const STATUS_MESSAGES = Object.freeze({
  PENDING: {
    title: "Verification in progress",
    description:
      "Your store application is currently under administrator review.",
    tone: "warning",
  },

  VERIFIED: {
    title: "Your store is verified",
    description:
      "Your verification is complete. Business access depends on your account status.",
    tone: "success",
  },

  REJECTED: {
    title: "Verification requires correction",
    description:
      "Review the administrator feedback and provide revised evidence.",
    tone: "danger",
  },

  SUSPENDED: {
    title: "Store verification suspended",
    description:
      "Your store verification is restricted. Contact the administrator.",
    tone: "neutral",
  },
});

function VerificationBanner({ vendor }) {
  const config =
    STATUS_MESSAGES[vendor.verificationStatus] ?? {
      title: "Verification status unavailable",
      description:
        "Please refresh your profile.",
      tone: "neutral",
    };

  return (
    <section
      className={
        "es-vprofile-status-banner " +
        "es-vprofile-status-banner--" +
        config.tone
      }
      role="status"
    >
      <DashboardIcon
        name="verification"
        size={36}
      />

      <div className="es-vprofile-status-banner__content">
        <h2>{config.title}</h2>
        <p>{config.description}</p>
      </div>

      <ManagementStatusBadge
        status={vendor.verificationStatus}
      />

    </section>
  );
}

export default function VendorStoreProfilePage({
  dataSource,
}) {
  const profile =
    useVendorProfile(dataSource);

  const [editingVendor, setEditingVendor] =
    useState(null);

  const [verificationForm, setVerificationForm] =
    useState(null);

  const {
    vendor,
    permissions,
    history,
    loading,
    error,
    isMock,
    mutationPending,
    mutationError,
    mutationSuccess,
    retry,
  } = profile;

  return (
    <div
      className="es-vprofile"
      aria-busy={loading}
    >

      <ManagementPageHeader
        eyebrow="Vendor Center / Store Management"
        title="Your Store Profile"
        description="Build trust and manage your store information, verification and business access."
        icon="store"
        isMock={isMock}
      />

      {isMock && (
        <div className="es-vprofile-demo">
          <DashboardIcon name="audit" size={20} />
          <p>
            DEMO MODE - This page uses simulated data.
            Changes are not saved to the production database.
          </p>
        </div>
      )}

      {mutationSuccess && (
        <div
          className="es-vprofile-message es-vprofile-message--success"
          role="status"
        >
          {mutationSuccess.message}
        </div>
      )}

      {mutationError && (
        <div
          className="es-vprofile-message es-vprofile-message--error"
          role="alert"
        >
          {mutationError.message}
        </div>
      )}

      {error ? (
        <ManagementState
          status="error"
          title="Unable to load store profile"
          description={error.message}
          onRetry={retry}
        />
      ) : loading && !vendor ? (
        <ManagementState
          status="loading"
          title="Loading store profile..."
        />
      ) : !vendor ? (
        <section className="es-vprofile-card">
          <ManagementState
            status="empty"
            title="Create your store profile"
            description="Complete your store information and submit evidence to begin verification."
          />

          {permissions.canCreate && (
            <button
                type="button"
                className="es-vprofile-button"
                disabled={mutationPending || loading}
                onClick={() => {
                  profile.clearMutationFeedback();

                  setVerificationForm({
                    action: PROFILE_ACTION.CREATE,
                    initialVendor: null,
                  });
                }}
              >
                Create Store Profile
              </button>
          )}
        </section>
      ) : (
        <>

          <VerificationBanner vendor={vendor} />

          {loading && (
            <p
              className="es-vprofile-note"
              role="status"
            >
              Refreshing store information...
            </p>
          )}

          <div className="es-vprofile-main-grid">

            <div className="es-vprofile-primary-column">

              <StoreInformation
                vendor={vendor}
                permissions={permissions}
                disabled={mutationPending || loading}
                onEdit={() => {
                  profile.clearMutationFeedback();

                  setEditingVendor(
                    structuredClone(vendor)
                  );
                }}
              />

              <VendorBusinessEligibility
                vendor={vendor}
                permissions={permissions}
              />

            </div>

            <div className="es-vprofile-secondary-column">

              <VerificationProgress
                vendor={vendor}
                permissions={permissions}
                disabled={mutationPending || loading}
                onResubmit={() => {
                  profile.clearMutationFeedback();

                  setVerificationForm({
                    action: PROFILE_ACTION.RESUBMIT,
                    initialVendor: structuredClone(vendor),
                  });
                }}
                onUpdateEvidence={() => {
                  profile.clearMutationFeedback();

                  setVerificationForm({
                    action: PROFILE_ACTION.UPDATE_EVIDENCE,
                    initialVendor: structuredClone(vendor),
                  });
                }}
              />

              <VendorVerificationHistory
                history={history}
              />

            </div>

          </div>



        </>
      )}

    {editingVendor && (
        <StoreProfileEditModal
          initialVendor={editingVendor}
          currentVendor={vendor}
          permissions={permissions}
          pending={mutationPending}
          loading={loading}
          onSave={profile.updateProfile}
          onClose={() => {
            setEditingVendor(null);
          }}
        />
      )}
{verificationForm && (
        <VerificationSubmissionModal
          key={verificationForm.action}
          action={verificationForm.action}
          initialVendor={
            verificationForm.initialVendor
          }
          currentVendor={vendor}
          permissions={permissions}
          pending={mutationPending}
          loading={loading}
          onClose={() => {
            setVerificationForm(null);
          }}
          onSubmit={async ({
            action,
            profile: input,
            evidenceReference,
            expectedVendor,
          }) => {
            switch (action) {
              case PROFILE_ACTION.CREATE:
                return profile.createProfile(
                  input,
                  evidenceReference
                );

              case PROFILE_ACTION.RESUBMIT:
                return profile.resubmitVerification(
                  evidenceReference,
                  expectedVendor
                );

              case PROFILE_ACTION.UPDATE_EVIDENCE:
                return profile.updateEvidence(
                  evidenceReference,
                  expectedVendor
                );

              default:
                return {
                  ok: false,
                  code: "INVALID_ACTION",
                  message: "Unknown verification action.",
                };
            }
          }}
        />
      )}
</div>
  );
}
