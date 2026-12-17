
import { apiRequest } from "../../../api/client.js";

export function getCategories() {
  return apiRequest("/categories");
}

export function getProducts(params = {}) {
  const query = new URLSearchParams();

  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") {
      query.set(key, value);
    }
  });

  const queryString = query.toString();

  return apiRequest(
    `/products${queryString ? `?${queryString}` : ""}`
  );
}

export function getProductById(id) {
  return apiRequest(`/products/${encodeURIComponent(id)}`);
}

export function getProductPriceTiers(id) {
  return apiRequest(
    `/products/${encodeURIComponent(id)}/price-tiers`
  );
}

export function getProductPriceEstimate(id, qty, rentalDates = {}) {
  const query = new URLSearchParams({ qty: String(qty) });

  Object.entries(rentalDates).forEach(([key, value]) => {
    if (value) query.set(key, value);
  });

  return apiRequest(
    `/products/${encodeURIComponent(id)}/price-estimate?${query}`
  );
}

export function getVendorById(id) {
  return apiRequest(`/vendors/${encodeURIComponent(id)}`);
}
