import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const source = (await readFile(new URL('../../src/api/client.js', import.meta.url), 'utf8'))
  .replace('import.meta.env.VITE_API_BASE_URL', 'undefined');
const clientUrl = `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const { ApiError, apiRequest } = await import(clientUrl);

function response({ status = 200, body = { data: null } } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(),
    json: async () => body,
  };
}

test('API client enforces auth and preserves public, cancellation, and HTTP behavior', async () => {
  const previous = {
    fetch: globalThis.fetch,
    sessionStorage: Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage'),
    window: Object.getOwnPropertyDescriptor(globalThis, 'window'),
  };
  const storage = new Map();
  const removed = [];
  const redirects = [];
  let fetchCalls = 0;
  let lastOptions;

  globalThis.sessionStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => {
      storage.delete(key);
      removed.push(key);
    },
  };
  globalThis.window = {
    location: {
      pathname: '/marketplace',
      assign: (path) => redirects.push(path),
    },
  };
  globalThis.fetch = async (_url, options) => {
    fetchCalls += 1;
    lastOptions = options;
    return response({ body: { data: { amount: 0 } } });
  };

  try {
    await assert.rejects(
      apiRequest('/private', { requiresAuth: true }),
      (error) => error instanceof ApiError && error.status === 401 && error.code === 'UNAUTHORIZED'
    );
    assert.equal(fetchCalls, 0, 'missing-token auth request is not sent');

    const publicData = await apiRequest('/public');
    assert.deepEqual(publicData, { amount: 0 });
    assert.equal(lastOptions.headers.Authorization, undefined);

    storage.set('event_supply_token', 'opaque-test-token');
    const controller = new AbortController();
    const privateData = await apiRequest('/private', {
      requiresAuth: true,
      signal: controller.signal,
    });
    assert.deepEqual(privateData, { amount: 0 });
    assert.equal(lastOptions.headers.Authorization, 'Bearer opaque-test-token');
    assert.equal(lastOptions.signal, controller.signal);

    const fetchBeforeAbort = globalThis.fetch;
    globalThis.fetch = async () => {
      const error = new Error('request aborted');
      error.name = 'AbortError';
      throw error;
    };
    await assert.rejects(
      apiRequest('/public', { signal: controller.signal }),
      (error) => error.name === 'AbortError'
    );
    globalThis.fetch = fetchBeforeAbort;

    globalThis.fetch = async () => response({
      status: 401,
      body: { code: 'SESSION_EXPIRED', message: 'Session expired' },
    });
    await assert.rejects(
      apiRequest('/private', { requiresAuth: true }),
      (error) => error.status === 401 && error.code === 'SESSION_EXPIRED'
    );
    assert.equal(storage.has('event_supply_token'), false);
    assert.deepEqual(removed, ['event_supply_token']);
    assert.deepEqual(redirects, ['/login']);

    storage.set('event_supply_token', 'opaque-test-token');
    globalThis.fetch = async () => response({
      status: 403,
      body: { code: 'FORBIDDEN', message: 'Forbidden' },
    });
    await assert.rejects(
      apiRequest('/private', { requiresAuth: true }),
      (error) => error.status === 403 && error.code === 'FORBIDDEN'
    );
    assert.equal(storage.get('event_supply_token'), 'opaque-test-token');
    assert.deepEqual(redirects, ['/login']);

    globalThis.fetch = async () => { throw new TypeError('offline'); };
    await assert.rejects(
      apiRequest('/public'),
      (error) => error.code === 'NETWORK_ERROR' && error.status === 0
    );
  } finally {
    globalThis.fetch = previous.fetch;
    if (previous.sessionStorage) {
      Object.defineProperty(globalThis, 'sessionStorage', previous.sessionStorage);
    } else {
      delete globalThis.sessionStorage;
    }
    if (previous.window) {
      Object.defineProperty(globalThis, 'window', previous.window);
    } else {
      delete globalThis.window;
    }
  }
});
