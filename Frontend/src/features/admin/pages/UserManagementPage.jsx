import React from "react";

import {
  ManagementPageHeader,
  ManagementState,
} from "../../dashboard-shared/components/ManagementComponents.jsx";

import {
  useUserManagement,
} from "../hooks/useUserManagement.js";

import UserManagementSummary from
  "../components/UserManagementSummary.jsx";

import UserManagementFilters from
  "../components/UserManagementFilters.jsx";

import UserDirectory from
  "../components/UserDirectory.jsx";

import UserManagementDetail from
  "../components/UserManagementDetail.jsx";

import "../styles/userManagement.css";

export default function UserManagementPage({
  dataSource,
}) {
  const management =
    useUserManagement(dataSource);

  const {
    query,
    summary,
    users,
    pagination,
    loading,
    error,
    isEmpty,
    selectedUserId,
    selectedUser,
    detailLoading,
    detailError,
    isMock,
  } = management;

  return (
    <main className="es-users">
      <ManagementPageHeader
        eyebrow="ADMIN CENTER / USER MANAGEMENT"
        title="User Management"
        description="Monitor registered users and manage platform account access."
        icon="users"
        isMock={isMock}
      />

      {isMock && (
        <aside className="es-users-demo">
          <strong>DEMO MODE</strong>
          <span>
            This page uses simulated account data.
            Changes are not persisted to the production
            database.
          </span>
        </aside>
      )}

      <UserManagementSummary
        summary={summary}
        query={query}
        onRoleChange={management.setRoleFilter}
        onStatusChange={management.setStatusFilter}
        onReset={management.resetFilters}
        loading={loading}
      />

      <section className="es-users-panel">
        <header className="es-users-panel__header">
          <div>
            <h2>User Directory</h2>

            <p>
              Search, filter and review registered
              platform accounts.
            </p>
          </div>

          <span className="es-users-result-count">
            {loading
              ? "Updating..."
              : error
                ? "Unavailable"
                : `${pagination.total} users`}
          </span>
        </header>

        <UserManagementFilters
          query={query}
          onSearchChange={management.setSearch}
          onRoleChange={management.setRoleFilter}
          onStatusChange={management.setStatusFilter}
          onSortChange={management.setSort}
          onReset={management.resetFilters}
        />

        {error ? (
          <ManagementState
            status="error"
            title="Unable to load users"
            description={error.message}
            onRetry={management.retry}
          />
        ) : loading && !users.length ? (
          <ManagementState
            status="loading"
            title="Loading user directory"
            description="Preparing account information."
          />
        ) : isEmpty ? (
          <ManagementState
            status="empty"
            title="No users found"
            description="Try another search or reset the filters."
            onReset={management.resetFilters}
          />
        ) : (
          <>
            {loading && (
              <div
                className="es-users-refreshing"
                role="status"
              >
                Updating user directory...
              </div>
            )}

            <UserDirectory
              users={users}
              pagination={pagination}
              loading={loading}
              onOpenUser={management.openUser}
              onPageChange={management.setPage}
              onPageSizeChange={management.setPageSize}
            />
          </>
        )}
      </section>

      {selectedUserId && (
        <UserManagementDetail
          key={selectedUserId}
          user={selectedUser}
          permissions={management.permissions}
          availableActions={management.availableActions}
          history={management.history}
          loading={detailLoading}
          error={detailError}
          mutationPending={management.mutationPending}
          onRetry={management.retry}
          mutationSuccess={management.mutationSuccess}
          onRequestAction={(action, options) => {
            if (action === "SUSPEND_ACCOUNT") {
              return management.suspendUser(options);
            }

            if (action === "REACTIVATE_ACCOUNT") {
              return management.reactivateUser(options);
            }

            return Promise.resolve({
              ok: false,
              error: {
                code: "INVALID_ACTION",
                message: "Unknown account action.",
              },
            });
          }}
          onClose={management.closeUser}
        />
      )}
    </main>
  );
}
