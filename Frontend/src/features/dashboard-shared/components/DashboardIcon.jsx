
import React from "react";

/* Event Supply - Illustrated Duotone Icons */

const accent = "#93C5FD";
const secondary = "#60A5FA";

const iconPaths = {
  dashboard: (
    <>
      <rect x="3" y="3" width="11" height="11"
        rx="2" fill={accent} />
      <rect x="18" y="3" width="11" height="11"
        rx="2" fill="none" />
      <rect x="3" y="18" width="11" height="11"
        rx="2" fill="none" />
      <rect x="18" y="18" width="11" height="11"
        rx="2" fill={accent} />
    </>
  ),

  verification: (
    <>
      <path
        d="M16 2 29 7v9c0 7-7 12-13 15C10 28 3 23 3 16V7Z"
        fill={accent}
      />
      <circle cx="16" cy="15" r="8"
        fill="#FFFFFF" stroke="none" />
      <path d="m12 15 3 3 6-7"
        stroke="#013880" fill="none"
        strokeWidth="2.4" />
    </>
  ),

  users: (
    <>
      <circle cx="11" cy="8" r="5"
        fill={accent} />
      <path
        d="M2 29v-5a9 9 0 0 1 18 0v5Z"
        fill={accent}
      />
      <circle cx="24" cy="9" r="4"
        fill="none" />
      <path d="M24 17q7 0 7 8v4h-8"
        fill="none" />
    </>
  ),

  products: (
    <>
      <path d="m3 8 13-6 13 6-13 7Z"
        fill={accent} />
      <path d="M3 8v15l13 7V15Z"
        fill={secondary} />
      <path d="M16 15 29 8v15l-13 7Z"
        fill="none" />
      <path d="m10 5 13 7v6"
        fill="none" />
    </>
  ),

  orders: (
    <>
      <path d="M2 3h5l4 18h16l4-14H8"
        fill={accent} />
      <path d="M12 13h17M15 8l2 12M23 8l-1 12"
        fill="none" />
      <circle cx="13" cy="28" r="2.5"
        fill={secondary} />
      <circle cx="26" cy="28" r="2.5"
        fill={secondary} />
    </>
  ),

  audit: (
    <>
      <rect x="5" y="5" width="23" height="25"
        rx="3" fill={accent} />
      <rect x="10" y="8" width="15" height="19"
        rx="2" fill="#FFFFFF" stroke="none" />
      <rect x="11" y="2" width="11" height="6"
        rx="2" fill={secondary} />
      <path d="m12 13 2 2 3-4M19 14h4M12 20h11M12 24h8"
        stroke="#013880" fill="none" />
    </>
  ),

  analytics: (
    <>
      <path d="M3 3v26h27"
        fill="none" />
      <rect x="7" y="19" width="6" height="10"
        rx="1.5" fill={accent} />
      <rect x="16" y="12" width="6" height="17"
        rx="1.5" fill={secondary} />
      <rect x="25" y="4" width="5" height="25"
        rx="1.5" fill={accent} />
    </>
  ),

  store: (
    <>
      <rect x="5" y="13" width="22" height="17"
        rx="2" fill={accent} />
      <path d="m2 12 5-9h18l5 9Z"
        fill={secondary} />
      <path
        d="M2 12q0 7 7 4 7 5 14 0 7 3 7-4"
        fill={accent}
      />
      <rect x="9" y="20" width="7" height="10"
        rx="1" fill="#FFFFFF" />
      <rect x="20" y="20" width="4" height="5"
        rx="1" fill="#FFFFFF" />
    </>
  ),

  quotation: (
    <>
      <path d="M3 6 20 3l6 25-18 3Z"
        fill={secondary} stroke="none" />
      <path d="M8 2h13l8 8v19H8Z"
        fill={accent} />
      <path d="M21 2v8h8"
        fill="#FFFFFF" />
      <path d="M13 14h11M13 19h11M13 24h7"
        fill="none" />
    </>
  ),

  reviews: (
    <>
      <path
        d="m16 3 4 9 10 1-7 7 2 10-9-5-9 5 2-10-7-7 10-1Z"
        fill={secondary}
        stroke="none"
        transform="rotate(-8 16 16)"
      />
      <path
        d="m16 2 4 9 10 1-7 7 2 10-9-5-9 5 2-10-7-7 10-1Z"
        fill={accent}
      />
      <path d="m16 7 2 6 7 1"
        stroke="#FFFFFF" fill="none" />
    </>
  ),

  logout: (
    <>
      <rect x="3" y="3" width="17" height="26"
        rx="3" fill={accent} />
      <path d="M20 3v6M20 23v6"
        fill="none" />
      <path d="M13 16h17m-7-7 7 7-7 7"
        fill="none" strokeWidth="2.2" />
    </>
  ),
};

export default function DashboardIcon({
  name,
  size = 22,
  className,
}) {
  if (!Object.hasOwn(iconPaths, name)) {
    return null;
  }

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      {iconPaths[name]}
    </svg>
  );
}
