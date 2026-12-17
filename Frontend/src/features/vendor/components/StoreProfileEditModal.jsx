import "../styles/storeProfileEditModal.css";

import React, {
  useEffect,
  useRef,
  useState,
} from "react";

import DashboardIcon from "../../dashboard-shared/components/DashboardIcon.jsx";

import {
  ManagementStatusBadge,
} from "../../dashboard-shared/components/ManagementComponents.jsx";

import {
  PROFILE_LIMITS,
  validateProfileInput,
} from "../domain/vendorProfileRules.js";

const FIELD_CONFIG = [
  {
    name: "storeName",
    label: "Store Name",
    multiline: false,
    rows: 1,
  },
  {
    name: "address",
    label: "Store Address",
    multiline: true,
    rows: 3,
  },
  {
    name: "description",
    label: "Description",
    multiline: true,
    rows: 4,
  },
];

function getProfileFields(vendor) {
  return {
    storeName: vendor.storeName ?? "",
    address: vendor.address ?? "",
    description: vendor.description ?? "",
  };
}

export default function StoreProfileEditModal({
  initialVendor,
  currentVendor,
  permissions,
  pending,
  loading,
  onSave,
  onClose,
}) {
  const dialogRef = useRef(null);
  const submittingRef = useRef(false);

  const [form, setForm] = useState(
    () => getProfileFields(initialVendor)
  );

  const [errors, setErrors] = useState({});
  const [submitError, setSubmitError] =
    useState(null);

  const [localPending, setLocalPending] =
    useState(false);

  const busy = pending || localPending;

  const changed =
    JSON.stringify(form) !==
    JSON.stringify(
      getProfileFields(initialVendor)
    );

  const stale =
    JSON.stringify(initialVendor) !==
    JSON.stringify(currentVendor);

  const canSave =
    permissions.canEdit &&
    !stale &&
    !loading &&
    !busy &&
    changed;

  useEffect(() => {
    const dialog = dialogRef.current;

    const previousFocus =
      document.activeElement;

    if (dialog && !dialog.open) {
      dialog.showModal();
    }

    return () => {
      if (dialog?.open) {
        dialog.close();
      }

      if (previousFocus?.isConnected) {
        previousFocus.focus();
      }
    };
  }, []);

  function updateField(name, value) {
    setForm(previous => ({
      ...previous,
      [name]: value,
    }));

    setErrors(previous => ({
      ...previous,
      [name]: undefined,
    }));

    setSubmitError(null);
  }

  function handleClose() {
    if (busy || submittingRef.current) {
      return;
    }

    onClose();
  }

  async function handleSubmit(event) {
    event.preventDefault();

    if (
      !canSave ||
      submittingRef.current
    ) {
      return;
    }

    const validation =
      validateProfileInput(form);

    if (!validation.ok) {
      setErrors(
        validation.fields ?? {}
      );

      setSubmitError(
        validation.message
      );

      return;
    }

    submittingRef.current = true;
    setLocalPending(true);
    setSubmitError(null);

    try {
      const result = await onSave(
        validation.data,
        initialVendor
      );

      if (result.ok) {
        onClose();
      } else {
        setSubmitError(
          result.message ??
          "Unable to save your profile."
        );

        setErrors(
          result.fields ?? {}
        );
      }

    } catch (error) {
      setSubmitError(
        error.message ??
        "Unable to save your profile."
      );

    } finally {
      submittingRef.current = false;
      setLocalPending(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="es-vprofile-edit-modal"
      aria-labelledby="vendor-edit-title"
      onCancel={event => {
        event.preventDefault();
        handleClose();
      }}
    >

      <form
        className="es-vprofile-edit-form"
        onSubmit={handleSubmit}
        noValidate
      >

        <header className="es-vprofile-edit-header">

          <div className="es-vprofile-edit-header__icon">
            <DashboardIcon
              name="store"
              size={30}
            />
          </div>

          <div className="es-vprofile-edit-header__title">
            <h2 id="vendor-edit-title">
              Edit Store Profile
            </h2>

            <p>
              Update your business information.
            </p>
          </div>

          <button
            type="button"
            className="es-vprofile-edit-close"
            aria-label="Close edit profile"
            onClick={handleClose}
            disabled={busy}
          >
            &times;
          </button>

        </header>

        <div className="es-vprofile-edit-body">

          {stale && (
            <div
              className="es-vprofile-message es-vprofile-message--error"
              role="alert"
            >
              Your store information has changed
              since this form was opened.
              Close the form and open it again
              to review the latest data.
            </div>
          )}

          {!permissions.canEdit && !stale && (
            <div
              className="es-vprofile-message es-vprofile-message--error"
              role="alert"
            >
              Profile editing is currently unavailable.
            </div>
          )}

          {submitError && (
            <div
              className="es-vprofile-message es-vprofile-message--error"
              role="alert"
            >
              {submitError}
            </div>
          )}

          {FIELD_CONFIG.map(field => {
            const limits =
              PROFILE_LIMITS[field.name];

            const fieldId =
              `vendor-edit-${field.name}`;

            const props = {
              id: fieldId,
              name: field.name,
              value: form[field.name],

              disabled:
                busy ||
                stale ||
                !permissions.canEdit,

              maxLength: limits.max,
              required: true,

              "aria-invalid":
                Boolean(errors[field.name]),

              "aria-describedby":
                fieldId + "-hint" +
                (
                  errors[field.name]
                    ? " " + fieldId + "-error"
                    : ""
                ),

              onChange: event => {
                updateField(
                  field.name,
                  event.target.value
                );
              },
            };

            return (
              <div
                key={field.name}
                className="es-vprofile-edit-field"
              >

                <label htmlFor={fieldId}>
                  {field.label}
                  <span aria-hidden="true"> *</span>
                </label>

                {field.multiline ? (
                  <textarea
                    {...props}
                    rows={field.rows}
                  />
                ) : (
                  <input
                    {...props}
                    type="text"
                    autoFocus
                  />
                )}

                <div
                  id={fieldId + "-hint"}
                  className="es-vprofile-edit-hint"
                >
                  <span>
                    {limits.min}-{limits.max} characters
                  </span>

                  <span>
                    {form[field.name].length}/{limits.max}
                  </span>
                </div>

                {errors[field.name] && (
                  <p
                    id={fieldId + "-error"}
                    className="es-vprofile-edit-error"
                  >
                    {errors[field.name]}
                  </p>
                )}

              </div>
            );
          })}

          <section className="es-vprofile-edit-readonly">

            <div className="es-vprofile-card__heading">
              <div>
                <h3>Account Information</h3>
                <p>Read-only account information.</p>
              </div>

              <DashboardIcon
                name="users"
                size={23}
              />
            </div>

            <dl className="es-vprofile-fields es-vprofile-fields--owner">

              <div>
                <dt>Owner name</dt>
                <dd>
                  {initialVendor.owner?.name ?? "-"}
                </dd>
              </div>

              <div>
                <dt>Account status</dt>
                <dd>
                  <ManagementStatusBadge
                    status={initialVendor.accountStatus}
                  />
                </dd>
              </div>

              <div>
                <dt>Email address</dt>
                <dd>
                  {initialVendor.owner?.email ?? "-"}
                </dd>
              </div>

              <div>
                <dt>Verification status</dt>
                <dd>
                  <ManagementStatusBadge
                    status={initialVendor.verificationStatus}
                  />
                </dd>
              </div>

            </dl>

          </section>

          <p className="es-vprofile-note">
            Updating store information does not
            automatically change verification status
            in this DEMO.
          </p>

        </div>

        <footer className="es-vprofile-edit-footer">

          <button
            type="button"
            className="es-vprofile-button es-vprofile-button--outline"
            disabled={busy}
            onClick={handleClose}
          >
            Cancel
          </button>

          <button
            type="submit"
            className="es-vprofile-button"
            disabled={!canSave}
          >
            {busy ? "Saving..." : "Save Changes"}
          </button>

        </footer>

      </form>

    </dialog>
  );
}
