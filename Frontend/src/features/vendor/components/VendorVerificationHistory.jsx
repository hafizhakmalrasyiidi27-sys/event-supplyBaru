import React from "react";

import DashboardIcon from "../../dashboard-shared/components/DashboardIcon.jsx";

import {
  ManagementStatusBadge,
} from "../../dashboard-shared/components/ManagementComponents.jsx";

import {
  formatProfileDate,
} from "./VerificationProgress.jsx";

const ACTION_LABELS = Object.freeze({
  CREATE_PROFILE: "Store profile created",
  UPDATE_PROFILE: "Store information updated",
  RESUBMIT_VERIFICATION: "Verification resubmitted",
  UPDATE_EVIDENCE: "Verification evidence updated",
  APPROVE: "Verification approved",
  REJECT: "Verification rejected",
  SUSPEND: "Store verification suspended",
  REINSTATE: "Store verification reinstated",
});

export default function VendorVerificationHistory({
  history = [],
}) {
  const records = [...history].reverse();

  return (
    <section className="es-vprofile-card">

      <div className="es-vprofile-card__heading">
        <div>
          <h2>Verification History</h2>
          <p>Track previous profile and verification activities.</p>
        </div>

        <span className="es-vprofile-record-count">
          {records.length} activities
        </span>
      </div>

      {records.length === 0 ? (
        <div className="es-vprofile-empty-history">

          <DashboardIcon name="audit" size={36} />

          <strong>No verification history yet</strong>

          <p>
            New verification activities will
            appear here.
          </p>

        </div>
      ) : (
        <ol className="es-vprofile-history">

          {records.map(record => (
            <li key={record.id}>

              <div className="es-vprofile-history__icon">
                <DashboardIcon
                  name="audit"
                  size={23}
                />
              </div>

              <div className="es-vprofile-history__content">

                <strong>
                  {ACTION_LABELS[record.action]
                    ?? record.action}
                </strong>

                <small>
                  {formatProfileDate(record.timestamp)}
                </small>

                <div className="es-vprofile-history__statuses">

                  {record.previousStatus && (
                    <>
                      <ManagementStatusBadge
                        status={record.previousStatus}
                      />
                      <span aria-hidden="true">→</span>
                    </>
                  )}

                  {record.nextStatus && (
                    <ManagementStatusBadge
                      status={record.nextStatus}
                    />
                  )}

                </div>

                {record.reason && (
                  <p>{record.reason}</p>
                )}

              </div>

            </li>
          ))}

        </ol>
      )}

    </section>
  );
}
