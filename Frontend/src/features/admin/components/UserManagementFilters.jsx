import React from "react";

export default function UserManagementFilters({
  query,
  onSearchChange,
  onRoleChange,
  onStatusChange,
  onSortChange,
  onReset,
}) {
  const hasFilters =
    Boolean(query.search) ||
    query.role !== "ALL" ||
    query.accountStatus !== "ALL" ||
    query.sort !== "NAME_ASC";

  return (
    <section
      className="es-users-filters"
      aria-label="User directory filters"
    >
      <label className="es-users-field es-users-search">
        <span>Search Users</span>

        <input
          type="search"
          value={query.search}
          onChange={event =>
            onSearchChange(event.target.value)
          }
          placeholder="Search name, email or user ID..."
          maxLength={200}
        />
      </label>

      <label className="es-users-field">
        <span>Role</span>

        <select
          value={query.role}
          onChange={event =>
            onRoleChange(event.target.value)
          }
        >
          <option value="ALL">All Roles</option>
          <option value="STUDENT">Student</option>
          <option value="VENDOR">Vendor</option>
          <option value="ADMIN">Administrator</option>
        </select>
      </label>

      <label className="es-users-field">
        <span>Account Status</span>

        <select
          value={query.accountStatus}
          onChange={event =>
            onStatusChange(event.target.value)
          }
        >
          <option value="ALL">All Status</option>
          <option value="ACTIVE">Active</option>
          <option value="SUSPENDED">Suspended</option>
        </select>
      </label>

      <label className="es-users-field">
        <span>Sort By</span>

        <select
          value={query.sort}
          onChange={event =>
            onSortChange(event.target.value)
          }
        >
          <option value="NAME_ASC">Name A-Z</option>
          <option value="NAME_DESC">Name Z-A</option>
          <option value="NEWEST">Newest Account</option>
          <option value="OLDEST">Oldest Account</option>
          <option value="LAST_LOGIN">Last Login</option>
        </select>
      </label>

      <button
        type="button"
        className="es-users-button es-users-reset"
        disabled={!hasFilters}
        onClick={onReset}
      >
        Reset
      </button>
    </section>
  );
}
