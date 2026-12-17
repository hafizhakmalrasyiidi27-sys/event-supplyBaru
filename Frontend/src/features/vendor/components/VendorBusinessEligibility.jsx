import React from "react";

import DashboardIcon from "../../dashboard-shared/components/DashboardIcon.jsx";

export default function VendorBusinessEligibility({
  vendor,
  permissions,
}) {
  const eligible =
    permissions.businessEligible === true;

  const items = [
    "Publish marketplace products",
    "Confirm new orders",
  ];

  return (
    <section className="es-vprofile-card">

      <div className="es-vprofile-card__heading">
        <div>
          <h2>Business Eligibility</h2>
          <p>Your current business access.</p>
        </div>

        <DashboardIcon
          name="verification"
          size={28}
        />
      </div>

      <div className={
        "es-vprofile-eligibility " +
        (eligible
          ? "es-vprofile-eligibility--active"
          : "es-vprofile-eligibility--restricted")
      }>
        <strong>
          {eligible
            ? "Eligible for business"
            : "Business access restricted"}
        </strong>

        <p>
          {eligible
            ? "Your account is active and your store is verified."
            : "An active account and verified store are required."}
        </p>
      </div>

      <ul className="es-vprofile-eligibility__list">
        {items.map(item => (
          <li key={item}>
            <span aria-hidden="true">
              {eligible ? "✓" : "–"}
            </span>
            {item}
          </li>
        ))}
      </ul>

      <p className="es-vprofile-note">
        Final authorization is enforced by the backend.
      </p>

    </section>
  );
}
