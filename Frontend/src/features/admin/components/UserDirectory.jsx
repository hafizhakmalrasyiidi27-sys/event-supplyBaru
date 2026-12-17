import React from "react";

import {
  ManagementStatusBadge,
} from "../../dashboard-shared/components/ManagementComponents.jsx";

const ROLE_LABELS = {
  ADMIN: "Administrator",
  STUDENT: "Student",
  VENDOR: "Vendor",
};

const dateFormatter =
  new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });

export function formatUserDate(value) {
  if (!value) return "Not available";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "Not available";
  }

  return dateFormatter.format(date);
}

function initials(name) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map(part => part.charAt(0))
    .join("")
    .toUpperCase();
}

function UserIdentity({ user }) {
  return (
    <div className="es-users-identity">
      <span
        className={
          `es-users-avatar es-users-avatar--${user.role.toLowerCase()}`
        }
        aria-hidden="true"
      >
        {initials(user.name)}
      </span>

      <div className="es-users-identity__content">
        <strong>{user.name}</strong>

        <span>{user.email}</span>

        <small>{user.id}</small>
      </div>
    </div>
  );
}

function RoleBadge({ role }) {
  return (
    <span
      className={
        `es-users-role es-users-role--${role.toLowerCase()}`
      }
    >
      {ROLE_LABELS[role] || role}
    </span>
  );
}

function DetailButton({
  user,
  onOpenUser,
  disabled,
}) {
  return (
    <button
      type="button"
      className="es-users-button es-users-button--detail"
      onClick={() => onOpenUser(user.id)}
      disabled={disabled}
      aria-label={`View detail for ${user.name}`}
    >
      View Detail
    </button>
  );
}

export default function UserDirectory({
  users,
  pagination,
  loading = false,
  onOpenUser,
  onPageChange,
  onPageSizeChange,
}) {
  return (
    <div
      className="es-users-directory"
      aria-busy={loading}
    >
      <div className="es-users-table-wrapper">
        <table className="es-users-table">
          <thead>
            <tr>
              <th scope="col">User</th>
              <th scope="col">Role</th>
              <th scope="col">Account Status</th>
              <th scope="col">Last Login</th>
              <th scope="col">Created Date</th>
              <th scope="col">Action</th>
            </tr>
          </thead>

          <tbody>
            {users.map(user => (
              <tr key={user.id}>
                <td>
                  <UserIdentity user={user} />
                </td>

                <td>
                  <RoleBadge role={user.role} />
                </td>

                <td>
                  <ManagementStatusBadge
                    status={user.accountStatus}
                  />
                </td>

                <td>
                  {formatUserDate(user.lastLoginAt)}
                </td>

                <td>
                  {formatUserDate(user.createdAt)}
                </td>

                <td>
                  <DetailButton
                    user={user}
                    onOpenUser={onOpenUser}
                    disabled={loading}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="es-users-mobile-list">
        {users.map(user => (
          <article
            key={user.id}
            className="es-users-mobile-card"
          >
            <UserIdentity user={user} />

            <div className="es-users-mobile-meta">
              <div>
                <span>Role</span>
                <RoleBadge role={user.role} />
              </div>

              <div>
                <span>Account Status</span>

                <ManagementStatusBadge
                  status={user.accountStatus}
                />
              </div>

              <div>
                <span>Last Login</span>
                <strong>
                  {formatUserDate(user.lastLoginAt)}
                </strong>
              </div>

              <div>
                <span>Created Date</span>
                <strong>
                  {formatUserDate(user.createdAt)}
                </strong>
              </div>
            </div>

            <DetailButton
              user={user}
              onOpenUser={onOpenUser}
              disabled={loading}
            />
          </article>
        ))}
      </div>

      <footer className="es-users-pagination">
        <span>
          Showing {pagination.from}-
          {pagination.to} of {pagination.total} users
        </span>

        <label className="es-users-page-size">
          <span>Rows per page</span>

          <select
            value={pagination.pageSize}
            disabled={loading}
            onChange={event =>
              onPageSizeChange(
                Number(event.target.value)
              )
            }
          >
            {[5, 10, 20, 50].map(size => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </label>

        <nav
          className="es-users-page-controls"
          aria-label="Directory pagination"
        >
          <button
            type="button"
            className="es-users-button"
            disabled={
              loading ||
              pagination.page <= 1
            }
            onClick={() =>
              onPageChange(pagination.page - 1)
            }
            aria-label="Previous page"
          >
            Prev
          </button>

          <span>
            {pagination.page} / {pagination.totalPages}
          </span>

          <button
            type="button"
            className="es-users-button"
            disabled={
              loading ||
              pagination.page >= pagination.totalPages
            }
            onClick={() =>
              onPageChange(pagination.page + 1)
            }
            aria-label="Next page"
          >
            Next
          </button>
        </nav>
      </footer>
    </div>
  );
}
