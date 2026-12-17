import React from "react";
import EventSupplyIllustration from "./EventSupplyIllustration.jsx";
import "../styles/dashboardHero.css";

export default function DashboardHero({
  eyebrow = "EVENT SUPPLY PLATFORM",
  title = "Event Procurement Command Center.",
  description = "Manage vendors, listings and orders in one integrated workspace.",
}) {
  return (
    <section
      className="es-dashboard-hero"
      aria-label={title}
    >
      <div className="es-dashboard-hero__content">

        <span className="es-dashboard-hero__eyebrow">
          {eyebrow}
        </span>

        <h2 className="es-dashboard-hero__title">
          {title}
        </h2>

        <p className="es-dashboard-hero__description">
          {description}
        </p>

      </div>

      <div className="es-dashboard-hero__illustration">
        <EventSupplyIllustration />
      </div>

    </section>
  );
}
