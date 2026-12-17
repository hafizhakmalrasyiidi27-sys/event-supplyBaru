
const API_BASE_URL =
  (import.meta.env?.VITE_API_BASE_URL || '/api').replace(/\/+$/, '');

const TOKEN_KEY = 'event_supply_token';

export class ApiError extends Error {
  constructor(message, status, code, errors = [], retryAfter = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.errors = errors;
    this.retryAfter = retryAfter;
  }
}

export async function apiRequest(
  endpoint,
  {
    method = 'GET',
    body,
    headers = {},
    requiresAuth = false,
    includeResponseMetadata = false,
    signal,
  } = {}
) {
  const requestHeaders = {
    Accept: 'application/json',
    ...headers,
  };

  if (body !== undefined) {
    requestHeaders['Content-Type'] = 'application/json';
  }

  const token = requiresAuth ? sessionStorage.getItem(TOKEN_KEY) : null;
  if (requiresAuth) {

    if (!token) {
      throw new ApiError(
        'Sesi autentikasi tidak tersedia. Silakan login kembali.',
        401,
        'UNAUTHORIZED'
      );
    }

    requestHeaders.Authorization = `Bearer ${token}`;
  }

  let response;

  try {
    response = await fetch(
      `${API_BASE_URL}${endpoint.replace(/^\/?(?:api\/)?/, '/')}`,
      {
        method,
        headers: requestHeaders,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal,
      }
    );
  } catch (error) {
    // Request cancellation is expected during navigation and stale searches.
    if (error?.name === 'AbortError') {
      throw error;
    }

    throw new ApiError(
      'Tidak dapat terhubung ke server. Periksa koneksi kamu.',
      0,
      'NETWORK_ERROR'
    );
  }

  const result = await response.json().catch(() => null);

  if (!response.ok) {
    const errorCode = result?.code || 'UNKNOWN_ERROR';

    if (requiresAuth && response.status === 401 && sessionStorage.getItem(TOKEN_KEY) === token) {
      sessionStorage.removeItem(TOKEN_KEY);

      if (
        typeof window !== 'undefined' &&
        !['/login', '/register'].includes(window.location.pathname)
      ) {
        window.location.assign('/login');
      }
    }

    throw new ApiError(
      result?.message || 'Terjadi kesalahan pada server.',
      response.status,
      errorCode,
      result?.errors || [],
      response.headers.get('Retry-After')
    );
  }

  const data = result?.data;

  // Preserve the existing data-only return contract for all current consumers.
  // Opt-in consumers can inspect response metadata, including ETag if present,
  // without changing the behavior of existing API calls.
  if (includeResponseMetadata) {
    return {
      data,
      metadata: {
        status: response.status,
        headers: response.headers,
        etag: response.headers.get('ETag'),
      },
    };
  }

  return data;
}
