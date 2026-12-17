
import React from "react";
import "../styles/adminStatCard.css";

export default function AdminStatCard({
  title,
  value,
  description,
  icon,
  variant = "blue",
}) {
  return (
    <article className="admin-stat-card">
      <div className="admin-stat-card__header">
        <span className="admin-stat-card__title">
          {title}
        </span>

        {icon && (
          <span
            className={`admin-stat-card__icon admin-stat-card__icon--${variant}`}
            aria-hidden="true"
          >
            {icon}
          </span>
        )}
      </div>

      <p className="admin-stat-card__value">
        {value}
      </p>

      {description && (
        <p className="admin-stat-card__description">
          {description}
        </p>
      )}
    </article>
  );
}
