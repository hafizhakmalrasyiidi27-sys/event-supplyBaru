import assert from 'node:assert/strict';
import { test } from 'node:test';

import { notFoundHandler } from '../middleware/not-found.mjs';
import { AppError } from '../utils/app-error.mjs';

function createFixture(headersSent = false) {
  const nextCalls = [];
  const nextResult = Symbol('next result');
  const req = {
    originalUrl: '/api/demo-missing-path?marker=demo-query-value',
    query: { marker: 'demo-query-value' },
  };
  const res = {
    headersSent,
    status() {
      assert.fail('notFoundHandler tidak boleh memanggil status()');
    },
    json() {
      assert.fail('notFoundHandler tidak boleh memanggil json()');
    },
    end() {
      assert.fail('notFoundHandler tidak boleh memanggil end()');
    },
  };

  function next(...args) {
    nextCalls.push(args);
    return nextResult;
  }

  return { req, res, next, nextCalls, nextResult };
}

test('meneruskan satu AppError 404 dengan pesan dan kode publik tetap', () => {
  const { req, res, next, nextCalls, nextResult } = createFixture();

  const result = notFoundHandler(req, res, next);

  assert.strictEqual(result, nextResult);
  assert.strictEqual(nextCalls.length, 1);
  assert.strictEqual(nextCalls[0].length, 1);
  const [error] = nextCalls[0];
  assert.ok(error instanceof AppError);
  assert.strictEqual(error.status, 404);
  assert.strictEqual(error.publicMessage, 'Route not found');
  assert.strictEqual(error.publicCode, 'ROUTE_NOT_FOUND');
});

test('tidak menyalin URL atau nilai kueri ke pesan error', () => {
  const { req, res, next, nextCalls } = createFixture();

  notFoundHandler(req, res, next);

  const [error] = nextCalls[0];
  for (const message of [error.message, error.publicMessage]) {
    assert.ok(!message.includes(req.originalUrl));
    assert.ok(!message.includes('demo-missing-path'));
    assert.ok(!message.includes(req.query.marker));
  }
});

test('meneruskan alur tanpa membuat 404 setelah header terkirim', () => {
  const { req, res, next, nextCalls, nextResult } = createFixture(true);

  const result = notFoundHandler(req, res, next);

  assert.strictEqual(result, nextResult);
  assert.deepStrictEqual(nextCalls, [[]]);
});