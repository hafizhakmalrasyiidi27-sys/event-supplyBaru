import { useNavigate, useSearchParams } from 'react-router-dom';
import { useEffect, useState } from "react";
import ProductCard from "../components/ProductCard.jsx";
import { marketplaceService } from "../api/marketplaceService.js";
import "../styles/marketplace.css";

const categoryIcons = {
  Merchandise: "🎁",
  "Event Equipment": "🎤",
  "Event Services": "📸",
};

export default function MarketplaceHome() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const search = params.get('search') || '';
  const [page, setPage] = useState(1);
  const [selectedCategoryId, setSelectedCategoryId] = useState("");
  const [categories, setCategories] = useState([]);
  const [products, setProducts] = useState([]);
  const [totalProducts, setTotalProducts] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retryCount, setRetryCount] = useState(0);

  // Mengambil kategori dari marketplace service
  useEffect(() => {
    let ignore = false;

    async function loadCategories() {
      try {
        const data = await marketplaceService.getCategories();

        if (!ignore) {
          setCategories(Array.isArray(data) ? data : []);
        }
      } catch (err) {
        if (!ignore) {
          setError(err.message || "Gagal mengambil kategori.");
        }
      }
    }

    loadCategories();

    return () => {
      ignore = true;
    };
  }, []);

  // Mengambil produk berdasarkan pencarian dan kategori
  useEffect(() => {
    let ignore = false;

    async function loadProducts() {
      setLoading(true);
      setError("");

      const params = {
        search: search.trim() || undefined,
        categoryId: selectedCategoryId || undefined,
        page,
        limit: 20,
      };

      try {
        const result = await marketplaceService.getProducts(params);

        if (!ignore) {
          setProducts(result?.items || []);
          setTotalProducts(result?.pagination?.totalItems ?? 0);
        }
      } catch (err) {
        if (!ignore) {
          setProducts([]);
          setTotalProducts(0);
          setError(err.message || "Gagal mengambil produk.");
        }
      } finally {
        if (!ignore) {
          setLoading(false);
        }
      }
    }

    loadProducts();

    return () => {
      ignore = true;
    };
  }, [search, selectedCategoryId, retryCount, page]);

  function handleViewDetail(product) {
    navigate(`/marketplace/products/${product.id}`);
  }

  useEffect(() => setPage(1), [search, selectedCategoryId]);

  function handleRetry() {
    setRetryCount((count) => count + 1);
  }

  return (
    <div>

      <main className="marketplace-container">
        {/* HERO BANNER */}
        <section className="marketplace-hero">
          <div className="marketplace-hero__content">
            <span className="marketplace-hero__eyebrow">
              ✦ EVENT PROCUREMENT PLATFORM
            </span>

            <h1>
              Make Your Event
              <br />
              <span>Unforgettable!</span>
            </h1>

            <p>
              Everything you need to plan, prepare, and create
              amazing events. Discover products and trusted
              vendors in one place.
            </p>

            <button
              className="marketplace-hero__button"
              onClick={() =>
                document
                  .getElementById("marketplace-products")
                  ?.scrollIntoView({ behavior: "smooth" })
              }
            >
              Explore Products <span>→</span>
            </button>

            <div className="marketplace-hero__trust">
              <span>✓ Easy to discover</span>
              <span>✓ Multiple vendors</span>
            </div>
          </div>

          <div className="marketplace-hero__visual">
            <div className="hero-circle hero-circle--one"></div>
            <div className="hero-circle hero-circle--two"></div>

            <div className="hero-floating-card hero-floating-card--top">
              <span>🎁</span>
              <div>
                <strong>Merchandise</strong>
                <small>Custom your event</small>
              </div>
            </div>

            <div className="hero-main-illustration">
              <div className="hero-package">
                <span>ES</span>
                <div className="hero-package__ribbon"></div>
              </div>
              <span className="hero-sparkle hero-sparkle--one">✦</span>
              <span className="hero-sparkle hero-sparkle--two">✧</span>
              <span className="hero-sparkle hero-sparkle--three">✦</span>
            </div>

            <div className="hero-floating-card hero-floating-card--bottom">
              <span>🎤</span>
              <div>
                <strong>Event Equipment</strong>
                <small>Ready for your event</small>
              </div>
            </div>
          </div>
        </section>

        {/* CATEGORY SECTION */}
        <section className="marketplace-categories">
          <div className="marketplace-section-heading">
            <div>
              <span className="section-eyebrow">DISCOVER MORE</span>
              <h2>Explore Categories</h2>
              <p>Find everything your event needs.</p>
            </div>
          </div>

          <div className="marketplace-category-list">
            <button
              className={!selectedCategoryId ? "active" : ""}
              onClick={() => setSelectedCategoryId("")}
            >
              <span className="category-icon category-icon--all">
                ✨
              </span>
              <span>All Products</span>
            </button>

            {categories.map((category, index) => (
              <button
                key={category.id}
                className={
                  String(selectedCategoryId) === String(category.id)
                    ? "active"
                    : ""
                }
                onClick={() => setSelectedCategoryId(String(category.id))}
              >
                <span
                  className={`category-icon category-icon--${index + 1}`}
                >
                  {categoryIcons[category.name] || "📦"}
                </span>
                <span>{category.name}</span>
              </button>
            ))}
          </div>
        </section>

        {/* PRODUCT SECTION */}
        <section
          className="marketplace-products"
          id="marketplace-products"
        >
          <div className="marketplace-section-heading">
            <div>
              <span className="section-eyebrow">HANDPICKED FOR YOU</span>
              <h2>Featured Products</h2>
              <p>Explore products and services from our vendors.</p>
            </div>

            <span className="marketplace-product-count">
              {totalProducts} products
            </span>
          </div>

          <div className="marketplace-product-grid">
            {loading ? (
              <div className="marketplace-empty">
                <span>⏳</span>
                <h3>Loading products...</h3>
                <p>Please wait while we find products for you.</p>
              </div>
            ) : error ? (
              <div className="marketplace-empty">
                <span>⚠️</span>
                <h3>Something went wrong</h3>
                <p>{error}</p>
                <button onClick={handleRetry}>Try Again</button>
              </div>
            ) : products.length > 0 ? (
              products.map((product) => (
                <ProductCard
                  key={product.id}
                  product={product}
                  onViewDetail={handleViewDetail}
                />
              ))
            ) : (
              <div className="marketplace-empty">
                <span>🔎</span>
                <h3>No products found</h3>
                <p>
                  Try another keyword or choose a different category.
                </p>
              </div>
            )}
          </div>
        </section>

        {/* BOTTOM BANNER */}
        <section className="marketplace-bottom-banner">
          <div>
            <span>LET'S MAKE IT HAPPEN</span>
            <h2>Planning an event?</h2>
            <p>
              Find the right products and services for your next
              big idea.
            </p>
          </div>

          <div className="marketplace-bottom-banner__icon">
            🎉
          </div>
        </section>
              <nav className="es-workspace-actions" aria-label="Halaman katalog">
          <button onClick={() => setPage(page - 1)} disabled={page === 1 || loading}>Sebelumnya</button>
          <button onClick={() => setPage(page + 1)} disabled={page * 20 >= totalProducts || loading}>Berikutnya</button>
        </nav>
      </main>

      <footer className="marketplace-footer">
        <div>
          <strong>event.supply</strong>
          <p>One Platform for Every Event Need.</p>
        </div>

        <span>© 2026 Event Supply. All rights reserved.</span>
      </footer>
    </div>
  );
}
