import React, {
  useEffect,
  useRef,
  useState,
} from "react";

import DashboardIcon from "../../dashboard-shared/components/DashboardIcon.jsx";

import {
  PROFILE_ACTION,
  PROFILE_LIMITS,
  validateProfileInput,
  validateEvidenceInput,
} from "../domain/vendorProfileRules.js";

import "../styles/storeProfileEditModal.css";
import "../styles/verificationSubmissionModal.css";

const CONFIG = Object.freeze({
  [PROFILE_ACTION.CREATE]: {
    title: "Create Store Profile",
    description:
      "Create your store and submit your first verification.",
    button: "Create & Submit",
    permission: "canCreate",
  },

  [PROFILE_ACTION.RESUBMIT]: {
    title: "Resubmit Verification",
    description:
      "Provide revised evidence for administrator review.",
    button: "Resubmit Verification",
    permission: "canResubmit",
  },

  [PROFILE_ACTION.UPDATE_EVIDENCE]: {
    title: "Update Verification Evidence",
    description:
      "Submit new evidence for verification review.",
    button: "Submit New Evidence",
    permission: "canUpdateEvidence",
  },
});

const PROFILE_FIELDS = [
  {
    name: "storeName",
    label: "Store Name",
    rows: 1,
  },
  {
    name: "address",
    label: "Store Address",
    rows: 3,
  },
  {
    name: "description",
    label: "Description",
    rows: 4,
  },
];

export default function VerificationSubmissionModal({
  action,
  initialVendor,
  currentVendor,
  permissions,
  pending,
  loading,
  onSubmit,
  onClose,
}) {
  const config = CONFIG[action];

  const dialogRef = useRef(null);
  const submittingRef = useRef(false);

  const [form, setForm] = useState({
    storeName: "",
    address: "",
    description: "",
  });

  const [reference, setReference] =
    useState("");

  const [confirmed, setConfirmed] =
    useState(false);

  const [errors, setErrors] =
    useState({});

  const [submitError, setSubmitError] =
    useState(null);

  const [localPending, setLocalPending] =
    useState(false);

  const isCreate =
    action === PROFILE_ACTION.CREATE;

  const isResubmit =
    action === PROFILE_ACTION.RESUBMIT;

  const isUpdate =
    action === PROFILE_ACTION.UPDATE_EVIDENCE;

  const busy = pending || localPending;

  const stale =
    JSON.stringify(initialVendor) !==
    JSON.stringify(currentVendor);

  const permitted =
    permissions[config.permission] === true;

  const canSubmit =
    permitted &&
    confirmed &&
    !busy &&
    !loading &&
    !stale;

  useEffect(() => {
    const dialog = dialogRef.current;
    const previousFocus = document.activeElement;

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

  function handleClose() {
    if (busy || submittingRef.current) return;
    onClose();
  }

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

  async function handleSubmit(event) {
    event.preventDefault();

    if (!canSubmit || submittingRef.current) {
      return;
    }

    const nextErrors = {};

    let normalizedProfile = null;

    if (isCreate) {
      const validation =
        validateProfileInput(form);

      if (!validation.ok) {
        Object.assign(
          nextErrors,
          validation.fields ?? {}
        );

        if (!Object.keys(nextErrors).length) {
          nextErrors.profile = validation.message;
        }
      } else {
        normalizedProfile = validation.data;
      }
    }

    const evidenceValidation =
      validateEvidenceInput(reference);

    if (!evidenceValidation.ok) {
      nextErrors.evidenceReference =
        evidenceValidation.message;
    }

    if (
      evidenceValidation.ok &&
      !isCreate &&
      evidenceValidation.data.reference.toUpperCase() ===
        initialVendor?.evidence?.reference?.toUpperCase()
    ) {
      nextErrors.evidenceReference =
        "Please provide a revised evidence reference.";
    }

    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors);
      setSubmitError(
        "Please correct the highlighted information."
      );
      return;
    }

    submittingRef.current = true;
    setLocalPending(true);
    setSubmitError(null);
    setErrors({});

    try {
      const result = await onSubmit({
        action,
        profile: normalizedProfile,
        evidenceReference:
          evidenceValidation.data.reference,
        expectedVendor: initialVendor,
      });

      if (result.ok) {
        onClose();
      } else {
        setSubmitError(
          result.message ??
          "Unable to submit verification."
        );

        setErrors(result.fields ?? {});
      }
    } catch (error) {
      setSubmitError(
        error.message ??
        "Unable to submit verification."
      );
    } finally {
      submittingRef.current = false;
      setLocalPending(false);
    }
  }

  const fieldsDisabled =
    busy || stale || !permitted;

  return (
    <dialog
      ref={dialogRef}
      className="es-vprofile-edit-modal es-vprofile-verification-modal"
      aria-labelledby="vendor-verification-title"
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
              name={isCreate ? "store" : "verification"}
              size={30}
            />
          </div>

          <div className="es-vprofile-edit-header__title">
            <h2 id="vendor-verification-title">
              {config.title}
            </h2>
            <p>{config.description}</p>
          </div>

          <button
            type="button"
            className="es-vprofile-edit-close"
            aria-label="Close verification form"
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
              Your store information has changed.
              Close this form and review the latest data.
            </div>
          )}

          {!permitted && !stale && (
            <div
              className="es-vprofile-message es-vprofile-message--error"
              role="alert"
            >
              This verification action is unavailable.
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

          {isCreate && PROFILE_FIELDS.map(field => {
            const limits = PROFILE_LIMITS[field.name];

            const fieldId =
              `verification-${field.name}`;

            const props = {
              id: fieldId,
              name: field.name,
              value: form[field.name],
              required: true,
              maxLength: limits.max,
              disabled: fieldsDisabled,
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

                {field.rows > 1 ? (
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

          {errors.profile && (
            <p className="es-vprofile-edit-error">
              {errors.profile}
            </p>
          )}

          {isResubmit && (
            <section className="es-vprofile-feedback">
              <strong>Administrator Feedback</strong>

              <p>
                {initialVendor?.reviewNote ??
                  "Revised verification evidence is required."}
              </p>
            </section>
          )}

          {isUpdate && (
            <section className="es-vprofile-submission-warning">
              <strong>
                Verification requires a new review
              </strong>

              <p>
                Your verification status will return
                to Pending. Publishing products and
                confirming new orders will be restricted
                until approval.
              </p>
            </section>
          )}

          {!isCreate && (
            <section className="es-vprofile-edit-readonly">
              <strong>Current Evidence Reference</strong>

              <p className="es-vprofile-reference-text">
                {initialVendor?.evidence?.reference ??
                  "No evidence available"}
              </p>
            </section>
          )}

          <div className="es-vprofile-edit-field">

            <label htmlFor="verification-evidence">
              Verification Evidence Reference
              <span aria-hidden="true"> *</span>
            </label>

            <input
              id="verification-evidence"
              type="text"
              value={reference}
              required
              placeholder="DEMO-EVIDENCE-REVISED-001"
              maxLength={PROFILE_LIMITS.evidenceReference.max}
              disabled={fieldsDisabled}
              aria-invalid={
                Boolean(errors.evidenceReference)
              }
              aria-describedby={
                "verification-evidence-hint" +
                (
                  errors.evidenceReference
                    ? " verification-evidence-error"
                    : ""
                )
              }
              onChange={event => {
                setReference(event.target.value);

                setErrors(previous => ({
                  ...previous,
                  evidenceReference: undefined,
                }));

                setSubmitError(null);
              }}
            />

            <div
              id="verification-evidence-hint"
              className="es-vprofile-edit-hint"
            >
              <span>DEMO reference only</span>
              <span>{reference.length}/200</span>
            </div>

            {errors.evidenceReference && (
              <p
                id="verification-evidence-error"
                className="es-vprofile-edit-error"
              >
                {errors.evidenceReference}
              </p>
            )}

          </div>

          <div className="es-vprofile-demo">
            <DashboardIcon name="audit" size={22} />

            <p>
              DEMO MODE - Use fictional evidence references.
              Do not submit real identity documents.
            </p>
          </div>

          <label className="es-vprofile-submission-confirm">

            <input
              type="checkbox"
              checked={confirmed}
              disabled={fieldsDisabled}
              onChange={event => {
                setConfirmed(event.target.checked);
              }}
            />

            <span>
              I understand that this submission
              requires administrator review.
            </span>

          </label>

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
            disabled={!canSubmit}
          >
            {busy ? "Submitting..." : config.button}
          </button>

        </footer>

      </form>
    </dialog>
  );
}
