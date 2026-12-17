
const categoryVisuals = {
  Merchandise: {
    icon: "🎁",
    label: "Event Merchandise",
    className: "merchandise",
  },
  "Event Equipment": {
    icon: "🎤",
    label: "Event Equipment",
    className: "equipment",
  },
  "Event Services": {
    icon: "📸",
    label: "Event Services",
    className: "services",
  },
};

const transactionLabels = {
  PURCHASE: "Pembelian",
  RENTAL: "Penyewaan",
  SERVICE: "Jasa",
};

function formatPrice(price) {
  if (price == null) return null;

  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(price);
}

export default function ProductCard({ product, onViewDetail }) {
  const isRFQ = product.mechanism === "RFQ";
  const isRental = product.transactionType === "RENTAL";

  const categoryName = product.category?.name || "Lainnya";

  const visual = categoryVisuals[categoryName] || {
    icon: "📦",
    label: "Event Supply",
    className: "default",
  };

  return (
    <article className="marketplace-product-card">
      <div className="marketplace-product-card__image">
        <div
          className={`marketplace-product-card__placeholder marketplace-product-card__placeholder--${visual.className}`}
        >
          <span className="marketplace-product-card__placeholder-icon">
            {visual.icon}
          </span>

          <span className="marketplace-product-card__placeholder-label">
            {visual.label}
          </span>
        </div>

        <span className="marketplace-product-card__category">
          {categoryName}
        </span>
      </div>

      <div className="marketplace-product-card__content">
        <span className="marketplace-product-card__transaction">
          {transactionLabels[product.transactionType] ||
            product.transactionType}
        </span>

        <h3>{product.name}</h3>

        <p className="marketplace-product-card__vendor">
          <span>By</span> {product.vendor?.name}
        </p>

        <div className="marketplace-product-card__price">
          {isRFQ ? (
            <strong>Minta Penawaran</strong>
          ) : product.startingPrice == null ? (
            <strong>Harga belum tersedia</strong>
          ) : (
            <>
              <strong>{formatPrice(product.startingPrice)}</strong>
              <span>
                / {product.unit}
                {isRental ? "/hari" : ""}
              </span>
            </>
          )}
        </div>

        <p className="marketplace-product-card__minimum">
          Minimum order: {product.minOrder} {product.unit}
        </p>

        <button
          type="button"
          className="marketplace-product-card__button"
          onClick={() => onViewDetail?.(product)}
        >
          Lihat Detail <span>→</span>
        </button>
      </div>
    </article>
  );
}
