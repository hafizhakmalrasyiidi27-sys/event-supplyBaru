
import React, {
  useState,
  useEffect,
  useRef,
  useId,
} from "react";

import "../styles/dashboardShell.css";

export default function DashboardShell({
  sidebar,
  header,
  children,
}) {
  const [isMenuOpen, setIsMenuOpen] = useState(false);

  const menuButtonRef = useRef(null);
  const dialogRef = useRef(null);
  const drawerId = useId();

  function openMenu() {
    setIsMenuOpen(true);
  }

  function closeMenu() {
    setIsMenuOpen(false);
  }

  // Open and close the mobile navigation drawer.
  useEffect(() => {
    const dialog = dialogRef.current;

    if (!dialog) return;

    if (isMenuOpen && !dialog.open) {
      dialog.showModal();
    } else if (!isMenuOpen && dialog.open) {
      dialog.close();
    }
  }, [isMenuOpen]);

  // Prevent background scrolling while the drawer is open.
  useEffect(() => {
    if (!isMenuOpen) return;

    const previousOverflow = document.body.style.overflow;

    document.body.style.overflow = "hidden";

    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [isMenuOpen]);

  // Automatically close the drawer on desktop.
  useEffect(() => {
    const desktopQuery = window.matchMedia(
      "(min-width: 769px)"
    );

    function handleResize(event) {
      if (event.matches) {
        setIsMenuOpen(false);
      }
    }

    desktopQuery.addEventListener("change", handleResize);

    return () => {
      desktopQuery.removeEventListener(
        "change",
        handleResize
      );
    };
  }, []);

  function handleDialogClose() {
    setIsMenuOpen(false);

    if (window.matchMedia("(max-width: 768px)").matches) {
      menuButtonRef.current?.focus();
    }
  }

  const mobileSidebar = React.isValidElement(sidebar)
    ? React.cloneElement(sidebar, {
        onNavigate: sidebar.props.onNavigate
          ? (item) => {
              sidebar.props.onNavigate(item);
              closeMenu();
            }
          : undefined,

        onLogout: sidebar.props.onLogout
          ? () => {
              closeMenu();
              sidebar.props.onLogout();
            }
          : undefined,
      })
    : sidebar;

  return (
    <div className="es-dashboard-shell">

      {/* Desktop sidebar */}
      <aside className="es-dashboard-shell__sidebar">
        {sidebar}
      </aside>

      {/* Mobile navigation drawer */}
      <dialog
        ref={dialogRef}
        id={drawerId}
        className="es-dashboard-shell__mobile-drawer"
        aria-label="Menu navigasi dashboard"
        onClose={handleDialogClose}
        onCancel={closeMenu}
        onClick={(event) => {
          if (event.target === event.currentTarget) {
            closeMenu();
          }
        }}
      >
        <div className="es-dashboard-shell__drawer-panel">

          <button
            type="button"
            className="es-dashboard-shell__close-menu"
            aria-label="Tutup menu navigasi"
            onClick={closeMenu}
          >
            <svg
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>

          {mobileSidebar}

        </div>
      </dialog>

      {/* Main workspace */}
      <div className="es-dashboard-shell__workspace">

        {/* Mobile topbar */}
        <div className="es-dashboard-shell__mobile-topbar">

          <button
            ref={menuButtonRef}
            type="button"
            className="es-dashboard-shell__menu-toggle"
            aria-label="Buka menu navigasi"
            aria-expanded={isMenuOpen}
            aria-controls={drawerId}
            aria-haspopup="dialog"
            onClick={openMenu}
          >
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M4 6h16M4 12h16M4 18h16" />
            </svg>
          </button>

          <span className="es-dashboard-shell__mobile-brand">
            Event Supply
          </span>

        </div>

        <header className="es-dashboard-shell__header">
          {header}
        </header>

        <main className="es-dashboard-shell__content">
          {children}
        </main>

      </div>
    </div>
  );
}
