import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';

import { createApp } from '../app.mjs';

const welcomeBody = {
  message: 'Welcome to Event Supply API',
  version: '0.1.0',
};

const routeNotFoundBody = {
  success: false,
  message: 'Route not found',
  code: 'ROUTE_NOT_FOUND',
};

function createDatabaseStub({ failure } = {}) {
  return {
    prepare(sql) {
      assert.strictEqual(sql, 'SELECT 1');

      return {
        get() {
          if (failure) {
            throw failure;
          }

          return { '1': 1 };
        },
      };
    },
  };
}

async function startTestServer(t, db = createDatabaseStub()) {
  const server = createApp({ db }).listen(0, '127.0.0.1');

  t.after(async () => {
    if (!server.listening) {
      return;
    }

    const closed = new Promise((resolve, reject) => {
      server.close((error) => {
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      });
    });

    server.closeAllConnections();
    await closed;
  });

  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

function request(baseUrl, path, options = {}) {
  return fetch(`${baseUrl}${path}`, {
    ...options,
    signal: AbortSignal.timeout(5_000),
  });
}

async function assertJsonResponse(response, status, body) {
  assert.strictEqual(response.status, status);
  assert.match(response.headers.get('content-type') ?? '', /^application\/json\b/i);
  assert.deepStrictEqual(await response.json(), body);
}

test('GET / mempertahankan respons sambutan', async (t) => {
  const baseUrl = await startTestServer(t);

  const response = await request(baseUrl, '/');

  await assertJsonResponse(response, 200, welcomeBody);
});

test('GET /api/health mempertahankan respons database terhubung', async (t) => {
  const baseUrl = await startTestServer(t);

  const response = await request(baseUrl, '/api/health');

  await assertJsonResponse(response, 200, {
    status: 'success',
    application: 'Event Supply',
    server: 'running',
    database: 'connected',
    version: '0.1.0',
  });
});

test('GET /api/health mengembalikan respons lama saat database gagal', async (t) => {
  const db = createDatabaseStub({
    failure: new Error('Demo SQLite exception for SELECT 1 in fixture-only.db'),
  });
  const baseUrl = await startTestServer(t, db);

  const response = await request(baseUrl, '/api/health');

  await assertJsonResponse(response, 500, {
    status: 'error',
    database: 'disconnected',
  });
});

test('GET route yang tidak dikenal mengembalikan 404 tanpa mencerminkan kueri', async (t) => {
  const baseUrl = await startTestServer(t);

  const response = await request(
    baseUrl,
    '/api/nonexistent?marker=demo-url-value',
  );

  await assertJsonResponse(response, 404, routeNotFoundBody);
});

test('POST route yang tidak dikenal dengan JSON valid mengembalikan 404', async (t) => {
  const baseUrl = await startTestServer(t);

  const response = await request(baseUrl, '/api/demo-post-marker', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ quantity: 1 }),
  });

  await assertJsonResponse(response, 404, routeNotFoundBody);
});

test('JSON rusak mengembalikan 400 tanpa body atau pesan parser asli', async (t) => {
  const baseUrl = await startTestServer(t);

  const response = await request(baseUrl, '/api/nonexistent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{"demo-malformed-marker": }',
  });

  await assertJsonResponse(response, 400, {
    success: false,
    message: 'Invalid JSON request body',
    code: 'INVALID_JSON',
  });
});

test('JSON di atas batas parser mengembalikan 413', async (t) => {
  const baseUrl = await startTestServer(t);

  const response = await request(baseUrl, '/api/nonexistent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ value: 'x'.repeat(128 * 1024) }),
  });

  await assertJsonResponse(response, 413, {
    success: false,
    message: 'Request body is too large',
    code: 'PAYLOAD_TOO_LARGE',
  });
});

test('CORS mengizinkan origin frontend yang dikonfigurasi', async (t) => {
  const baseUrl = await startTestServer(t);
  const origin = 'http://localhost:5173';

  const response = await request(baseUrl, '/', {
    headers: { Origin: origin },
  });

  assert.strictEqual(response.headers.get('access-control-allow-origin'), origin);
  await assertJsonResponse(response, 200, welcomeBody);
});

test('CORS tidak memberi izin browser untuk origin lain', async (t) => {
  const baseUrl = await startTestServer(t);
  const origin = 'https://frontend-demo.invalid';

  const response = await request(baseUrl, '/', {
    headers: { Origin: origin },
  });

  const allowedOrigin = response.headers.get('access-control-allow-origin');
  assert.notStrictEqual(allowedOrigin, origin);
  assert.notStrictEqual(allowedOrigin, '*');
  await assertJsonResponse(response, 200, welcomeBody);
});