import React from "react";

import DashboardIcon from "../../dashboard-shared/components/DashboardIcon.jsx";

import {
  ManagementStatusBadge,
} from "../../dashboard-shared/components/ManagementComponents.jsx";

export default function StoreInformation({
  vendor,
  permissions,
  onEdit,
  disabled = false,
}) {
  return (
    <section className="es-vprofile-card">

      <div className="es-vprofile-card__heading">
        <div>
          <h2>Store Information</h2>
          <p>Manage your business identity.</p>
        </div>

        {permissions.canEdit && (
          <button
            type="button"
            className="es-vprofile-button es-vprofile-button--outline"
            onClick={onEdit}
            disabled={disabled || !onEdit}
          >
            Edit Profile
          </button>
        )}
      </div>

      <div className="es-vprofile-store">
        <div className="es-vprofile-store__icon">
          <DashboardIcon name="store" size={40} />
        </div>

        <div className="es-vprofile-store__identity">
          <h3>{vendor.storeName}</h3>
          <p>Store ID: {vendor.id}</p>

          <ManagementStatusBadge
            status={vendor.verificationStatus}
          />
        </div>
      </div>

      <dl className="es-vprofile-fields">
        <div>
          <dt>Store name</dt>
          <dd>{vendor.storeName}</dd>
        </div>

        <div>
          <dt>Store address</dt>
          <dd>{vendor.address}</dd>
        </div>

        <div>
          <dt>Description</dt>
          <dd>{vendor.description}</dd>
        </div>
      </dl>

      <div className="es-vprofile-divider" />

      <div className="es-vprofile-card__heading">
        <div>
          <h2>Owner Information</h2>
          <p>Account identity associated with this store.</p>
        </div>

        <DashboardIcon name="users" size={26} />
      </div>

      <dl className="es-vprofile-fields es-vprofile-fields--owner">
        <div>
          <dt>Owner name</dt>
          <dd>{vendor.owner?.name ?? "-"}</dd>
        </div>

        <div>
          <dt>Email address</dt>
          <dd>{vendor.owner?.email ?? "-"}</dd>
        </div>

        <div>
          <dt>Account status</dt>
          <dd>
            <ManagementStatusBadge
              status={vendor.accountStatus}
            />
          </dd>
        </div>
      </dl>

      <p className="es-vprofile-note">
        Owner identity and account status cannot be
        changed through the store profile.
      </p>

    </section>
  );
}
