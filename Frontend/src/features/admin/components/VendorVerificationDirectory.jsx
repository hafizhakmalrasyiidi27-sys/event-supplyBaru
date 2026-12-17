/**
 * Event Supply - Vendor Verification Directory
 * Feature: A02
 */

import React from "react";

import {
  ManagementStatusBadge,
  ManagementState,
} from "../../dashboard-shared/components/ManagementComponents.jsx";

const VERIFICATION_OPTIONS = [
  ["ALL", "All verification statuses"],
  ["PENDING", "Pending"],
  ["VERIFIED", "Verified"],
  ["REJECTED", "Rejected"],
  ["SUSPENDED", "Suspended"],
];

const ACCOUNT_OPTIONS = [
  ["ALL", "All account statuses"],
  ["ACTIVE", "Active"],
  ["SUSPENDED", "Suspended"],
];

function formatDate(value) {
  if (!value) return "-";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "-";

  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Jakarta",
  }).format(date);
}

function VendorIdentity({ vendor }) {
  return (
    <div className="es-vdir-identity">
      <span className="es-vdir-avatar" aria-hidden="true">
        {vendor.storeName.slice(0, 2).toUpperCase()}
      </span>

      <div>
        <strong>{vendor.storeName}</strong>
        <small>{vendor.id}</small>
      </div>
    </div>
  );
}

function VendorTable({ items, onDetail, disabled }) {
  return (
    <div className="es-vdir-table-wrap">

      <table className="es-vdir-table">
        <thead>
          <tr>
            <th scope="col">Vendor / Store</th>
            <th scope="col">Owner</th>
            <th scope="col">Submitted Date</th>
            <th scope="col">Verification</th>
            <th scope="col">Account</th>
            <th scope="col">Action</th>
          </tr>
        </thead>

        <tbody>
          {items.map(vendor => (
            <tr key={vendor.id}>

              <td>
                <VendorIdentity vendor={vendor} />
              </td>

              <td>{vendor.ownerName}</td>

              <td>
                {formatDate(vendor.submittedAt)}
              </td>

              <td>
                <ManagementStatusBadge
                  status={vendor.verificationStatus}
                />
              </td>

              <td>
                <ManagementStatusBadge
                  status={vendor.accountStatus}
                />
              </td>

              <td>
                <button
                  type="button"
                  className="es-vdir-detail-button"
                  disabled={disabled}
                  aria-label={`View details for ${vendor.storeName}`}
                  onClick={() => onDetail(vendor.id)}
                >
                  Detail
                  <span aria-hidden="true"> &rarr;</span>
                </button>
              </td>

            </tr>
          ))}
        </tbody>
      </table>

    </div>
  );
}

function VendorMobileList({ items, onDetail, disabled }) {
  return (
    <div className="es-vdir-mobile-list">

      {items.map(vendor => (
        <article
          className="es-vdir-mobile-card"
          key={vendor.id}
        >
          <VendorIdentity vendor={vendor} />

          <div className="es-vdir-mobile-fields">

            <div>
              <small>Owner</small>
              <strong>{vendor.ownerName}</strong>
            </div>

            <div>
              <small>Submitted Date</small>
              <strong>
                {formatDate(vendor.submittedAt)}
              </strong>
            </div>

            <div>
              <small>Verification Status</small>
              <ManagementStatusBadge
                status={vendor.verificationStatus}
              />
            </div>

            <div>
              <small>Account Status</small>
              <ManagementStatusBadge
                status={vendor.accountStatus}
              />
            </div>

          </div>

          <button
            type="button"
            className="es-vdir-detail-button"
            disabled={disabled}
            onClick={() => onDetail(vendor.id)}
          >
            View Details &rarr;
          </button>

        </article>
      ))}

    </div>
  );
}

function Pagination({
  pagination,
  onPageChange,
  onPageSizeChange,
  disabled,
}) {
  const {
    page,
    pageSize,
    totalItems,
    totalPages,
  } = pagination;

  const firstItem =
    totalItems === 0
      ? 0
      : (page - 1) * pageSize + 1;

  const lastItem = Math.min(
    page * pageSize,
    totalItems
  );

  const firstPage = Math.max(
    1,
    Math.min(page - 2, totalPages - 4)
  );

  const pages = Array.from(
    { length: Math.min(5, totalPages) },
    (_, index) => firstPage + index
  );

  return (
    <div className="es-vdir-pagination">

      <p aria-live="polite">
        Showing {firstItem}-{lastItem} of {totalItems} vendors
      </p>

      <div className="es-vdir-pagination-controls">

        <label className="es-vdir-page-size">
          <span>Rows per page</span>

          <select
            value={pageSize}
            disabled={disabled}
            onChange={event =>
              onPageSizeChange(
                Number(event.target.value)
              )
            }
          >
            <option value={5}>5</option>
            <option value={10}>10</option>
            <option value={20}>20</option>
            <option value={50}>50</option>
          </select>
        </label>

        <nav
          className="es-vdir-page-buttons"
          aria-label="Vendor directory pagination"
        >
          <button
            type="button"
            aria-label="Previous page"
            disabled={disabled || page <= 1}
            onClick={() => onPageChange(page - 1)}
          >
            &lsaquo;
          </button>

          {pages.map(number => (
            <button
              type="button"
              key={number}
              disabled={disabled}
              className={
                number === page ? "is-current" : ""
              }
              aria-current={
                number === page ? "page" : undefined
              }
              aria-label={`Page ${number}`}
              onClick={() => onPageChange(number)}
            >
              {number}
            </button>
          ))}

          <button
            type="button"
            aria-label="Next page"
            disabled={
              disabled ||
              totalPages === 0 ||
              page >= totalPages
            }
            onClick={() => onPageChange(page + 1)}
          >
            &rsaquo;
          </button>
        </nav>

      </div>

    </div>
  );
}

export default function VendorVerificationDirectory({
  verification,
}) {
  const {
    items,
    query,
    pagination,
    loading,
    error,
    isEmpty,
    mutationPending,
    setSearch,
    setVerificationStatus,
    setAccountStatus,
    setPage,
    setPageSize,
    resetFilters,
    openVendor,
    retry,
  } = verification;

  return (
    <section
      className="es-vendor-verification__directory"
      aria-label="Vendor directory"
    >

      <div className="es-vendor-verification__directory-header">
        <div>
          <h2>Vendor Directory</h2>
          <p>
            Review registered vendors and verification applications.
          </p>
        </div>

        {!loading && !error && (
          <span
            className="es-vendor-verification__result-count"
            role="status"
          >
            {pagination.totalItems} vendors
          </span>
        )}
      </div>

      <div className="es-vdir-toolbar">

        <label className="es-vdir-search">
          <span>Search vendors</span>

          <input
            type="search"
            placeholder="Vendor, owner, email or ID..."
            value={query.search}
            onChange={event =>
              setSearch(event.target.value)
            }
          />
        </label>

        <label>
          <span>Verification status</span>

          <select
            value={query.verificationStatus}
            onChange={event =>
              setVerificationStatus(event.target.value)
            }
          >
            {VERIFICATION_OPTIONS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>

        <label>
          <span>Account status</span>

          <select
            value={query.accountStatus}
            onChange={event =>
              setAccountStatus(event.target.value)
            }
          >
            {ACCOUNT_OPTIONS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>

        <button
          type="button"
          className="es-vdir-reset"
          onClick={resetFilters}
        >
          Reset
        </button>

      </div>

      {loading ? (
        <ManagementState
          status="loading"
          title="Memuat data vendor..."
        />
      ) : error ? (
        <ManagementState
          status="error"
          title="Gagal memuat data vendor"
          description={error.message}
          onRetry={retry}
        />
      ) : isEmpty ? (
        <ManagementState
          status="empty"
          title="Tidak ada vendor ditemukan"
          description="Coba ubah pencarian atau filter."
          onReset={resetFilters}
        />
      ) : (
        <>
          <VendorTable
            items={items}
            onDetail={openVendor}
            disabled={mutationPending}
          />

          <VendorMobileList
            items={items}
            onDetail={openVendor}
            disabled={mutationPending}
          />

          <Pagination
            pagination={pagination}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
            disabled={mutationPending}
          />
        </>
      )}

    </section>
  );
}
