import React from "react";

export default function EventSupplyIllustration() {
  return (
    <svg
      className="es-event-illustration"
      viewBox="0 0 200 180"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      {/* Decorative background */}

      <circle
        cx="103" cy="88" r="84"
        fill="#ffffff" opacity="0.04"
      />

      <circle
        cx="103" cy="88" r="65"
        fill="#ffffff" opacity="0.05"
      />

      <ellipse
        cx="103" cy="151"
        rx="85" ry="13"
        fill="#012b63"
        opacity="0.45"
      />

      {/* Decorative sparkles */}

      <g
        stroke="#93c5fd"
        strokeWidth="2"
        strokeLinecap="round"
      >
        <path d="M25 13V29M17 21H33" />
        <path d="M164 18V36M155 27H173" />
        <path d="M183 62V72M178 67H188" />
      </g>

      {/* Event stage roof */}

      <g
        stroke="#dbeafe"
        strokeWidth="1.4"
        strokeLinejoin="round"
      >
        <path
          d="M28 47L41 30H139L152 47Z"
          fill="#dbeafe"
        />

        <path
          d="M28 47H152V61H28Z"
          fill="#93c5fd"
        />

        {/* Stage pillars */}

        <path
          d="M35 61H45V135H35Z"
          fill="#bfdbfe"
        />

        <path
          d="M135 61H145V135H135Z"
          fill="#93c5fd"
        />

        {/* Stage display */}

        <rect
          x="53" y="71"
          width="74" height="53"
          rx="5"
          fill="#175cb0"
        />

        <rect
          x="59" y="77"
          width="62" height="41"
          rx="3"
          fill="#013880"
        />

        <path
          d="M78 100L90 89L102 100"
          strokeWidth="3"
          strokeLinecap="round"
        />

        {/* Stage platform */}

        <path
          d="M30 135H151L164 147H17Z"
          fill="#60a5fa"
        />

        <path
          d="M17 147H164V154H17Z"
          fill="#175cb0"
        />

        {/* Sound system */}

        <rect
          x="9" y="89"
          width="24" height="49"
          rx="5"
          fill="#93c5fd"
        />

        <circle
          cx="21" cy="102" r="6"
          fill="#013880"
        />

        <circle
          cx="21" cy="122" r="8"
          fill="#013880"
        />

        {/* Procurement package */}

        <path
          d="M132 119L157 105L184 119L157 134Z"
          fill="#dbeafe"
        />

        <path
          d="M132 119V149L157 164V134Z"
          fill="#60a5fa"
        />

        <path
          d="M157 134L184 119V149L157 164Z"
          fill="#93c5fd"
        />

        <path
          d="M144 112L171 126V139"
          strokeWidth="2"
        />
      </g>
    </svg>
  );
}
