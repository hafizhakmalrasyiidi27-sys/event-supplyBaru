import { apiRequest } from './client.js';

export function authenticated(path, options = {}) {
  return apiRequest(path, { ...options, requiresAuth: true });
}

export function paged(path, page) {
  return authenticated(`${path}${path.includes('?') ? '&' : '?'}page=${page}`);
}

export function write(path, method, body, headers) {
  return authenticated(path, { method, body, headers });
}

export async function dashboardTransport(path, options) {
  const { data, metadata } = await apiRequest(path, { ...options, includeResponseMetadata: true });
  return { data, status: metadata.status };
}

export const money = value => value == null ? 'Belum tersedia' :
  new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(value);

export function wibTimestamp(localTime) {
  return new Date(`${localTime}:00+07:00`).toISOString();
}
