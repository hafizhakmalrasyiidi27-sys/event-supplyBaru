
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';

import { createApp } from '../app.mjs';

async function fixture(t, authRouter) {
  const db = {
    prepare() {
      return {
        get() {
          return { '1': 1 };
        },
      };
    },
  };

  const app = createApp({
    db,
    authRouter,
  });

  const server = app.listen(0, '127.0.0.1');

  await once(server, 'listening');

  t.after(async () => {
    const closed = new Promise((resolve, reject) => {
      server.close((error) =>
        error ? reject(error) : resolve()
      );
    });

    server.closeAllConnections();

    await closed;
  });

  return `http://127.0.0.1:${server.address().port}`;
}

test('app mounts injected authentication router before not-found middleware', async (t) => {
  const router = express.Router();

  router.get('/me', (req, res) => {
    return res.json({
      success: true,
      data: { id: 1 },
    });
  });

  const base = await fixture(t, router);

  const response = await fetch(
    `${base}/api/auth/me`
  );

  assert.equal(response.status, 200);

  assert.equal(
    response.headers.get('cache-control'),
    'no-store'
  );

  assert.deepEqual(await response.json(), {
    success: true,
    data: { id: 1 },
  });
});

test('malformed authentication JSON returns 400 with no-store', async (t) => {
  const router = express.Router();

  const base = await fixture(t, router);

  const response = await fetch(
    `${base}/api/auth/login`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: '{"email": }',
    }
  );

  assert.equal(response.status, 400);

  assert.equal(
    response.headers.get('cache-control'),
    'no-store'
  );

  const body = await response.json();

  assert.equal(body.code, 'INVALID_JSON');
});

test('frontend can read Retry-After header through CORS', async (t) => {
  const router = express.Router();

  router.post('/login', (req, res) => {
    res.set('Retry-After', '900');

    return res.status(429).json({
      success: false,
      message: 'Too many authentication attempts',
      code: 'RATE_LIMITED',
    });
  });

  const base = await fixture(t, router);

  const response = await fetch(
    `${base}/api/auth/login`,
    {
      method: 'POST',
      headers: {
        Origin: 'http://localhost:5173',
      },
    }
  );

  assert.equal(response.status, 429);

  assert.equal(
    response.headers.get('retry-after'),
    '900'
  );

  assert.equal(
    response.headers.get('access-control-allow-origin'),
    'http://localhost:5173'
  );

  assert.match(
    response.headers.get(
      'access-control-expose-headers'
    ) ?? '',
    /retry-after/i
  );
});