import React, { useId } from "react";

import DashboardIcon from "../../dashboard-shared/components/DashboardIcon.jsx";

import "../styles/recentActivities.css";

const dateFormatter = new Intl.DateTimeFormat(
  "id-ID",
  {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Jakarta",
  }
);

const timeFormatter = new Intl.DateTimeFormat(
  "id-ID",
  {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: "Asia/Jakarta",
  }
);

// Temporary presentation mapping.
// This mapping will be updated after API integration.

const activityConfig = {
  "Pengajuan verifikasi vendor": {
    icon: "verification",
    category: "Vendor",
  },
  "Pengguna baru": {
    icon: "users",
    category: "User",
  },
  "Pesanan baru": {
    icon: "orders",
    category: "Order",
  },
};

function getActivityConfig(title) {
  return Object.hasOwn(activityConfig, title)
    ? activityConfig[title]
    : {
        icon: "audit",
        category: "Activity",
      };
}

function formatActivityDate(timestamp) {
  return dateFormatter.format(
    new Date(timestamp)
  );
}

function formatActivityTime(timestamp) {
  return (
    timeFormatter
      .format(new Date(timestamp))
      .replace(":", ".") + " WIB"
  );
}

export default function RecentActivities({
  data,
}) {
  const componentId = useId();

  // Empty state.

  if (
    data == null ||
    (Array.isArray(data) && data.length === 0)
  ) {
    return (
      <section className="es-admin-dashboard__panel es-recent-activities">

        <h3 className="es-admin-dashboard__panel-title">
          Recent Activities
        </h3>

        <div
          className="es-recent-activities__empty"
          role="status"
        >
          <DashboardIcon
            name="audit"
            size={30}
          />

          <strong>Belum ada aktivitas</strong>

          <span>
            Aktivitas marketplace akan ditampilkan
            di sini.
          </span>
        </div>

      </section>
    );
  }

  // Validate activity data.

  const validData =
    Array.isArray(data) &&
    data.every(
      (item) =>
        typeof item?.id === "string" &&
        item.id.trim().length > 0 &&
        typeof item?.title === "string" &&
        item.title.trim().length > 0 &&
        typeof item?.description === "string" &&
        typeof item?.timestamp === "string" &&
        /(?:Z|[+-]\d{2}:\d{2})$/i.test(
          item.timestamp
        ) &&
        !Number.isNaN(
          new Date(item.timestamp).getTime()
        )
    ) &&
    new Set(
      data.map((item) => item.id)
    ).size === data.length;

  if (!validData) {
    return (
      <section className="es-admin-dashboard__panel es-recent-activities">

        <h3 className="es-admin-dashboard__panel-title">
          Recent Activities
        </h3>

        <p
          className="es-recent-activities__error"
          role="alert"
        >
          Data aktivitas marketplace tidak valid.
        </p>

      </section>
    );
  }

  // Sort activities without modifying source data.

  const activities = [...data].sort(
    (first, second) =>
      new Date(second.timestamp).getTime() -
      new Date(first.timestamp).getTime()
  );

  // Group activities by local date (WIB).

  const groupedActivities = new Map();

  activities.forEach((activity) => {
    const date = formatActivityDate(
      activity.timestamp
    );

    if (!groupedActivities.has(date)) {
      groupedActivities.set(date, []);
    }

    groupedActivities.get(date).push(activity);
  });

  return (
    <section
      className="es-admin-dashboard__panel es-recent-activities"
      aria-labelledby={`${componentId}-title`}
    >

      {/* PANEL HEADING */}

      <div className="es-recent-activities__heading">

        <div>
          <h3
            id={`${componentId}-title`}
            className="es-admin-dashboard__panel-title"
          >
            Recent Activities
          </h3>

          <p className="es-admin-dashboard__panel-description">
            Aktivitas terbaru marketplace.
          </p>
        </div>

        <div
          className="es-recent-activities__heading-icon"
          aria-hidden="true"
        >
          <DashboardIcon
            name="audit"
            size={20}
          />
        </div>

      </div>

      {/* GROUPED ACTIVITY TIMELINE */}

      <div className="es-recent-activities__groups">

        {Array.from(groupedActivities).map(
          ([date, items]) => (
            <div
              key={date}
              className="es-recent-activities__group"
            >

              {/* DATE GROUP */}

              <div className="es-recent-activities__date-group">

                <span>
                  {date}
                </span>

                <span
                  className="es-recent-activities__date-line"
                  aria-hidden="true"
                />

                <span className="es-recent-activities__group-count">
                  {items.length} aktivitas
                </span>

              </div>

              {/* ACTIVITY LIST */}

              <ul className="es-recent-activities__list">

                {items.map((activity) => {
                  const config =
                    getActivityConfig(
                      activity.title
                    );

                  return (
                    <li
                      key={activity.id}
                      className="es-recent-activities__item"
                    >

                      <div
                        className="es-recent-activities__icon"
                        aria-hidden="true"
                      >
                        <DashboardIcon
                          name={config.icon}
                          size={20}
                        />
                      </div>

                      <div className="es-recent-activities__content">

                        <div className="es-recent-activities__item-header">

                          <strong className="es-recent-activities__title">
                            {activity.title}
                          </strong>

                          <time
                            className="es-recent-activities__timestamp"
                            dateTime={activity.timestamp}
                            aria-label={
                              `${formatActivityDate(activity.timestamp)}, ` +
                              formatActivityTime(activity.timestamp)
                            }
                          >
                            {formatActivityTime(
                              activity.timestamp
                            )}
                          </time>

                        </div>

                        <p className="es-recent-activities__description">
                          {activity.description}
                        </p>

                        <div className="es-recent-activities__metadata">

                          <span className="es-recent-activities__category">
                            {config.category}
                          </span>

                        </div>

                      </div>

                    </li>
                  );
                })}

              </ul>

            </div>
          )
        )}

      </div>

    </section>
  );
}
