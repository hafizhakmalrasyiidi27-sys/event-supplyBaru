import assert from 'node:assert/strict';
import { test } from 'node:test';

import { errorHandler } from '../middleware/error-handler.mjs';
import { AppError } from '../utils/app-error.mjs';

function createFixture(headersSent = false) {
  const calls = [];
  const nextResult = Symbol('next result');
  const req = {};
  const res = {
    headersSent,
    status(statusCode) {
      calls.push(['status', statusCode]);
      return this;
    },
    json(body) {
      calls.push(['json', body]);
      return this;
    },
  };

  function next(...args) {
    calls.push(['next', ...args]);
    return nextResult;
  }

  return { req, res, next, calls, nextResult };
}

function assertErrorResponse(error, status, message, code) {
  const { req, res, next, calls } = createFixture();
  const result = errorHandler(error, req, res, next);

  assert.strictEqual(result, res);
  assert.deepStrictEqual(calls, [
    ['status', status],
    ['json', { success: false, message, code }],
  ]);
}

function assertGenericError(error, status = 500) {
  assertErrorResponse(error, status, 'Internal server error', 'INTERNAL_SERVER_ERROR');
}

const clientErrors = [
  [400, 'Invalid quantity', 'INVALID_QUANTITY'],
  [401, 'Authentication required', 'UNAUTHORIZED'],
  [403, 'Access denied', 'FORBIDDEN'],
  [404, 'Product not found', 'RESOURCE_NOT_FOUND'],
  [409, 'Insufficient stock', 'INSUFFICIENT_STOCK'],
];

for (const [status, publicMessage, publicCode] of clientErrors) {
  test(`meneruskan status dan field publik AppError ${status}`, () => {
    const error = new AppError({ status, publicMessage, publicCode });

    assertErrorResponse(error, status, publicMessage, publicCode);
  });
}

for (const status of [500, 503]) {
  test(`menjaga AppError ${status} tetap generik setelah field publik diubah`, () => {
    const error = new AppError({ status });
    error.publicMessage = 'Demo exception in fixture-only.db';
    error.publicCode = 'DEMO_INTERNAL_DETAIL';

    assertGenericError(error, status);
  });
}

const corruptedFields = [
  ['status salah tipe', 'status', '401'],
  ['publicMessage salah tipe', 'publicMessage', 42],
  ['publicCode salah tipe', 'publicCode', null],
  ['publicMessage kosong', 'publicMessage', ' \t'],
  ['publicCode kosong', 'publicCode', ''],
];

for (const [label, field, value] of corruptedFields) {
  test(`mengirim 500 jika AppError memiliki ${label}`, () => {
    const error = new AppError({ status: 400 });
    error[field] = value;

    assertGenericError(error);
  });
}

test('mengirim 500 jika getter AppError melempar', () => {
  const error = new AppError({ status: 400 });

  Object.defineProperty(error, 'publicMessage', {
    get() {
      throw new Error('Demo AppError getter exception');
    },
  });

  assertGenericError(error);
});

test('mengirim 500 jika getter objek error biasa melempar', () => {
  const error = {
    get type() {
      throw new Error('Demo parser getter exception');
    },
  };

  assertGenericError(error);
});

test('mengirim INVALID_JSON tanpa pesan dan body parser asli', () => {
  const error = Object.assign(new SyntaxError('Demo parser exception at position 8'), {
    type: 'entity.parse.failed',
    status: 400,
    body: '{"fixture-marker": }',
  });

  assertErrorResponse(error, 400, 'Invalid JSON request body', 'INVALID_JSON');
});

test('mengirim PAYLOAD_TOO_LARGE tanpa detail parser asli', () => {
  const error = Object.assign(new Error('Demo parser length exception'), {
    type: 'entity.too.large',
    status: 413,
    limit: 10,
    length: 20,
  });

  assertErrorResponse(error, 413, 'Request body is too large', 'PAYLOAD_TOO_LARGE');
});

for (const [type, status] of [
  ['entity.parse.failed', 413],
  ['entity.too.large', 400],
]) {
  test(`mengirim 500 untuk ${type} dengan status ${status} yang tidak cocok`, () => {
    const error = Object.assign(new Error('Demo parser mismatch'), { type, status });

    assertGenericError(error);
  });
}

test('mengirim respons generik untuk Error biasa', () => {
  assertGenericError(new Error('Demo exception from fixture-only.mjs'));
});

for (const status of [401, 403]) {
  test(`mengabaikan status ${status} pada error yang bukan AppError`, () => {
    const error = Object.assign(new Error('Demo untrusted exception'), {
      status,
      publicMessage: 'Demo untrusted message',
      publicCode: 'DEMO_UNTRUSTED_CODE',
    });

    assertGenericError(error);
  });
}

for (const [label, value] of [
  ['null', null],
  ['undefined', undefined],
  ['string', 'Demo thrown string'],
  ['number', 7],
  ['boolean', false],
]) {
  test(`mengirim 500 saat nilai error berupa ${label}`, () => {
    assertGenericError(value);
  });
}

test('mendelegasikan hanya error generik setelah header terkirim', () => {
  const { req, res, next, calls, nextResult } = createFixture(true);
  const originalError = new Error('Demo original exception', {
    cause: new Error('Demo original cause'),
  });
  originalError.stack = 'Demo stack at fixture-only.mjs:10:5';

  const result = errorHandler(originalError, req, res, next);

  assert.strictEqual(result, nextResult);
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].length, 2);
  const [method, delegatedError] = calls[0];
  assert.strictEqual(method, 'next');
  assert.ok(delegatedError instanceof Error);
  assert.notStrictEqual(delegatedError, originalError);
  assert.strictEqual(
    delegatedError.message,
    'Request failed after response headers were sent',
  );
  assert.strictEqual(delegatedError.stack, undefined);
  assert.strictEqual(delegatedError.cause, undefined);
});

test('langsung mendelegasikan setelah header terkirim tanpa membaca AppError', () => {
  const { req, res, next, calls, nextResult } = createFixture(true);
  const error = new AppError({ status: 409 });
  let statusReads = 0;

  Object.defineProperty(error, 'status', {
    get() {
      statusReads += 1;
      throw new Error('Demo status getter exception');
    },
  });

  const result = errorHandler(error, req, res, next);

  assert.strictEqual(result, nextResult);
  assert.strictEqual(statusReads, 0);
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0][0], 'next');
  assert.ok(calls[0][1] instanceof Error);
});