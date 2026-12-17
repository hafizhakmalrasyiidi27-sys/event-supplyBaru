
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../../../auth/authprovider.jsx";

export default function MarketplaceNavbar({ onSearch }) {
  const navigate = useNavigate();
  const { user, logout } = useAuth();

  async function handleLogout() {
    try {
      await logout();
      navigate("/login");
    } catch (error) {
      alert(error.message || "Logout gagal. Silakan coba lagi.");
    }
  }

  return (
    <header className="marketplace-navbar">
      <div className="marketplace-navbar__inner">

        <Link className="marketplace-navbar__brand" to="/marketplace">
          <div className="marketplace-navbar__logo">
            <span>ES</span>
            <i>✦</i>
          </div>

          <div className="marketplace-navbar__brand-text">
            <strong>event.supply</strong>
            <span>STUDENT MARKETPLACE</span>
          </div>
        </Link>

        <form
          className="marketplace-navbar__search"
          onSubmit={(event) => {
            event.preventDefault();
            const keyword = new FormData(
              event.currentTarget
            ).get("search");

            onSearch?.(keyword);
          }}
        >
          <span className="marketplace-search-icon">⌕</span>

          <input
            type="search"
            name="search"
            placeholder="Cari kebutuhan event kamu..."
            aria-label="Cari produk"
          />

          <button type="submit">Search</button>
        </form>

        <div className="marketplace-navbar__account">
          <div className="marketplace-navbar__avatar">
            {(user?.name || "S").charAt(0).toUpperCase()}
          </div>

          <div className="marketplace-navbar__user">
            <strong>{user?.name || "Student"}</strong>
            <span>Student Account</span>
          </div>

          <button
            type="button"
            className="marketplace-navbar__logout"
            onClick={handleLogout}
          >
            Logout
          </button>
        </div>

      </div>
    </header>
  );
}
