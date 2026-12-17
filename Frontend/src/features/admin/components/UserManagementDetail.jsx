import React, {
  useEffect,
  useRef,
  useId,
  useState,
} from "react";

import DashboardIcon from
  "../../dashboard-shared/components/DashboardIcon.jsx";

import {
  ManagementState,
  ManagementStatusBadge,
} from "../../dashboard-shared/components/ManagementComponents.jsx";

import {
  ACCOUNT_ACTION,
} from "../domain/userManagementRules.js";

import UserAccountConfirmation from
  "./UserAccountConfirmation.jsx";

import "../styles/userManagementDetail.css";

const ROLE_LABELS = {
  ADMIN: "Administrator",
  STUDENT: "Student",
  VENDOR: "Vendor",
};

const ACTION_LABELS = {
  SUSPEND_ACCOUNT: "Account suspended",
  REACTIVATE_ACCOUNT: "Account reactivated",
};

const dateFormatter =
  new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

function formatDateTime(value) {
  if (!value) return "Not available";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "Not available";
  }

  return `${dateFormatter.format(date)} WIB`;
}

function initials(name = "") {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map(part => part.charAt(0))
    .join("")
    .toUpperCase();
}

function InformationField({
  label,
  children,
  wide = false,
}) {
  return (
    <div
      className={[
        "es-user-detail__field",
        wide
          ? "es-user-detail__field--wide"
          : "",
      ].filter(Boolean).join(" ")}
    >
      <span>{label}</span>

      <div>{children}</div>
    </div>
  );
}

function SectionHeading({
  icon,
  title,
  children,
}) {
  return (
    <header className="es-user-detail__section-heading">
      <DashboardIcon
        name={icon}
        size={19}
      />

      <h3>{title}</h3>

      {children}
    </header>
  );
}

function AccountAccess({
  user,
  permissions,
}) {
  const protectedAccount =
    user.role === "ADMIN" ||
    permissions?.protectedAccount;

  const active =
    user.accountStatus === "ACTIVE";

  return (
    <section className="es-user-detail__section">
      <SectionHeading
        icon="verification"
        title="Account Access"
      />

      <div
        className={[
          "es-user-detail__access",
          active
            ? "es-user-detail__access--active"
            : "es-user-detail__access--suspended",
        ].join(" ")}
      >
        <DashboardIcon
          name="verification"
          size={25}
        />

        <div>
          <strong>
            {active
              ? "Account is active"
              : "Account is suspended"}
          </strong>

          <p>
            {active
              ? "Account access is permitted, subject to role and business eligibility requirements."
              : "Platform access is restricted under the account suspension policy. Production enforcement requires server-side authorization."}
          </p>
        </div>
      </div>

      {user.role === "VENDOR" && (
        <p className="es-user-detail__info-note">
          Account status is separate from store
          verification status. Changing an account
          status must not automatically change
          store verification.
        </p>
      )}

      {protectedAccount && (
        <div className="es-user-detail__protected">
          <DashboardIcon
            name="verification"
            size={22}
          />

          <div>
            <strong>Protected administrator account</strong>

            <p>
              Administrator accounts cannot be
              suspended, reactivated or assigned
              another role through this page.
            </p>
          </div>
        </div>
      )}
    </section>
  );
}

function AccountActivity({
  history = [],
}) {
  const events = [...history].reverse();

  return (
    <section className="es-user-detail__section">
      <SectionHeading
        icon="audit"
        title="Account Activity"
      >
        <span className="es-user-detail__count">
          {events.length}
          {" "}
          {events.length === 1
            ? "activity"
            : "activities"}
        </span>
      </SectionHeading>

      {!events.length ? (
        <div className="es-user-detail__empty">
          <DashboardIcon
            name="audit"
            size={28}
          />

          <strong>No recorded activity</strong>

          <p>
            Account status changes will appear here.
          </p>
        </div>
      ) : (
        <div className="es-user-detail__history">
          {events.map(event => (
            <article
              key={event.id}
              className="es-user-detail__event"
            >
              <span
                className="es-user-detail__event-icon"
              >
                <DashboardIcon
                  name="audit"
                  size={18}
                />
              </span>

              <div className="es-user-detail__event-content">
                <strong>
                  {ACTION_LABELS[event.action] ||
                    event.action}
                </strong>

                <small>
                  {event.actorName ||
                    "Administrator"}
                  {" | "}
                  {formatDateTime(event.timestamp)}
                </small>

                <div className="es-user-detail__transition">
                  <ManagementStatusBadge
                    status={event.previousStatus}
                  />

                  <span aria-hidden="true">
                    &rarr;
                  </span>

                  <ManagementStatusBadge
                    status={event.nextStatus}
                  />
                </div>

                {event.reason && (
                  <p>{event.reason}</p>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

export default function UserManagementDetail({
  user,
  permissions,
  availableActions = [],
  history = [],
  loading = false,
  error = null,
  mutationPending = false,
  onRetry,
  onClose,
  onRequestAction,
  mutationSuccess = null,
}) {
  const dialogRef = useRef(null);
  const closeButtonRef = useRef(null);

  const titleId = useId();

  const bodyRef = useRef(null);

  const [confirmation, setConfirmation] =
    useState(null);

  const busy = mutationPending;

  useEffect(() => {
    const dialog = dialogRef.current;
    const previousFocus =
      document.activeElement;

    if (dialog && !dialog.open) {
      dialog.showModal();
    }

    closeButtonRef.current?.focus();

    return () => {
      if (dialog?.open) {
        dialog.close();
      }

      if (previousFocus?.isConnected) {
        previousFocus.focus();
      }
    };
  }, []);

  function requestAction(action) {
    if (
      busy ||
      loading ||
      error ||
      !user ||
      !availableActions.includes(action) ||
      typeof onRequestAction !== "function"
    ) {
      return;
    }

    setConfirmation({
      action,
      reviewedUser: structuredClone(user),
    });
  }

  useEffect(() => {
    if (confirmation && bodyRef.current) {
      bodyRef.current.scrollTop =
        bodyRef.current.scrollHeight;
    }
  }, [confirmation]);

  async function confirmAction(action, options) {
    const result =
      await onRequestAction(action, options);

    if (result?.ok) {
      setConfirmation(null);
    }

    return result;
  }

  function handleClose() {
    if (confirmation && !busy) {
      setConfirmation(null);
      return;
    }
    if (!busy) {
      onClose?.();
    }
  }

  const canSuspend =
    Boolean(
      user &&
      permissions?.canSuspend &&
      availableActions.includes(
        ACCOUNT_ACTION.SUSPEND
      )
    );

  const canReactivate =
    Boolean(
      user &&
      permissions?.canReactivate &&
      availableActions.includes(
        ACCOUNT_ACTION.REACTIVATE
      )
    );

  const actionsReady =
    !loading &&
    !error &&
    !busy &&
    !confirmation &&
    typeof onRequestAction === "function";

  return (
    <dialog
      ref={dialogRef}
      className="es-user-detail"
      aria-labelledby={titleId}
      aria-busy={loading || busy}
      onCancel={event => {
        event.preventDefault();
        handleClose();
      }}
    >
      <header className="es-user-detail__header">
        <div className="es-user-detail__identity">
          <span
            className="es-user-detail__avatar"
            aria-hidden="true"
          >
            {user
              ? initials(user.name)
              : (
                <DashboardIcon
                  name="users"
                  size={28}
                />
              )}
          </span>

          <div className="es-user-detail__identity-text">
            <span className="es-user-detail__eyebrow">
              USER ACCOUNT DETAILS
            </span>

            <h2 id={titleId}>
              {user?.name || "User Detail"}
            </h2>

            {user && (
              <small>{user.id}</small>
            )}
          </div>
        </div>

        <button
          ref={closeButtonRef}
          type="button"
          className="es-user-detail__close"
          disabled={busy}
          onClick={handleClose}
          aria-label="Close user detail"
        >
          &times;
        </button>
      </header>

      <div ref={bodyRef} className="es-user-detail__body">
        {error ? (
          <ManagementState
            status="error"
            title="Unable to load user detail"
            description={error.message}
            onRetry={onRetry}
          />
        ) : loading && !user ? (
          <ManagementState
            status="loading"
            title="Loading user detail"
            description="Retrieving account information."
          />
        ) : user ? (
          <>
            {loading && (
              <div
                className="es-user-detail__refreshing"
                role="status"
              >
                Updating account information...
              </div>
            )}

                        {mutationSuccess?.userId === user.id && (
              <div
                className="es-user-detail__success"
                role="status"
              >
                <DashboardIcon
                  name="verification"
                  size={20}
                />

                <span>
                  {mutationSuccess.message}
                </span>
              </div>
            )}

            <div className="es-user-detail__badges">
              <span className="es-user-detail__role">
                {ROLE_LABELS[user.role] ||
                  user.role}
              </span>

              <ManagementStatusBadge
                status={user.accountStatus}
              />
            </div>

            <section className="es-user-detail__section">
              <SectionHeading
                icon="users"
                title="Account Information"
              />

              <div className="es-user-detail__grid">
                <InformationField
                  label="Full Name"
                >
                  {user.name}
                </InformationField>

                <InformationField
                  label="User ID"
                >
                  {user.id}
                </InformationField>

                <InformationField
                  label="Email Address"
                  wide
                >
                  {user.email}
                </InformationField>

                <InformationField
                  label="User Role"
                >
                  {ROLE_LABELS[user.role] ||
                    user.role}
                </InformationField>

                <InformationField
                  label="Account Status"
                >
                  <ManagementStatusBadge
                    status={user.accountStatus}
                  />
                </InformationField>

                <InformationField
                  label="Created Date"
                >
                  {formatDateTime(user.createdAt)}
                </InformationField>

                <InformationField
                  label="Last Login"
                >
                  {formatDateTime(user.lastLoginAt)}
                </InformationField>

                <InformationField
                  label="Last Account Update"
                  wide
                >
                  {formatDateTime(user.updatedAt)}
                </InformationField>
              </div>
            </section>

            <AccountAccess
              user={user}
              permissions={permissions}
            />

            <AccountActivity
              history={history}
            />

            {confirmation && (
              <UserAccountConfirmation
                key={
                  confirmation.action +
                  confirmation.reviewedUser.version
                }
                action={confirmation.action}
                reviewedUser={confirmation.reviewedUser}
                currentUser={user}
                availableActions={availableActions}
                loading={loading}
                pending={busy}
                onConfirm={confirmAction}
                onCancel={() => setConfirmation(null)}
              />
            )}

            {user.isMock && (
              <aside className="es-user-detail__demo">
                <strong>DEMO MODE</strong>

                <span>
                  Account data and activity are
                  simulated. Production session
                  revocation is not implemented
                  in this preview.
                </span>
              </aside>
            )}
          </>
        ) : (
          <ManagementState
            status="empty"
            title="No account information"
            description="Close the detail and select another user."
          />
        )}
      </div>

      <footer className="es-user-detail__footer">
        {!onRequestAction &&
          (canSuspend || canReactivate) &&
          !error && (
            <span className="es-user-detail__pending-note">
              Account actions are not enabled yet.
            </span>
          )}

        <div className="es-user-detail__buttons">
          <button
            type="button"
            className="es-users-button"
            disabled={busy}
            onClick={handleClose}
          >
            Close
          </button>

          {canSuspend && !error && (
            <button
              type="button"
              className="es-user-detail__action es-user-detail__action--danger"
              disabled={!actionsReady}
              onClick={() =>
                requestAction(
                  ACCOUNT_ACTION.SUSPEND
                )
              }
            >
              Suspend Account
            </button>
          )}

          {canReactivate && !error && (
            <button
              type="button"
              className="es-user-detail__action es-user-detail__action--primary"
              disabled={!actionsReady}
              onClick={() =>
                requestAction(
                  ACCOUNT_ACTION.REACTIVATE
                )
              }
            >
              Reactivate Account
            </button>
          )}
        </div>
      </footer>
    </dialog>
  );
}
