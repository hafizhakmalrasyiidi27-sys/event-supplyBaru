import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { AppError } from '../utils/app-error.mjs';
import { sendError } from '../utils/response.mjs';

function createMockResponse() {
  return {
    statusCode: undefined,
    body: undefined,

    status(statusCode) {
      this.statusCode = statusCode;
      return this;
    },

    json(body) {
      this.body = body;
      return this;
    },
  };
}

describe('AppError — konstruktor dan pewarisan', () => {
  test('menggunakan HTTP 500 dan nilai publik generik secara default', () => {
    const error = new AppError();

    assert.strictEqual(error.status, 500);
    assert.strictEqual(error.message, 'Internal server error');
    assert.strictEqual(error.publicMessage, 'Internal server error');
    assert.strictEqual(error.publicCode, 'INTERNAL_SERVER_ERROR');
  });

  test('memiliki nama AppError dan menginisialisasi Error bawaan', () => {
    const error = new AppError({
      status: 400,
      publicMessage: 'Invalid quantity',
      publicCode: 'INVALID_QUANTITY',
    });

    assert.strictEqual(error.name, 'AppError');
    assert.ok(error instanceof Error);
    assert.ok(error instanceof AppError);
    assert.strictEqual(error.message, 'Invalid quantity');
  });
});

describe('AppError — kesalahan klien', () => {
  const clientErrors = [
    [400, 'Invalid quantity', 'INVALID_QUANTITY'],
    [401, 'Authentication required', 'UNAUTHORIZED'],
    [403, 'Access denied', 'FORBIDDEN'],
    [404, 'Product not found', 'RESOURCE_NOT_FOUND'],
    [409, 'Insufficient stock', 'INSUFFICIENT_STOCK'],
  ];

  for (const [status, publicMessage, publicCode] of clientErrors) {
    test(`mempertahankan status, pesan, dan kode publik untuk HTTP ${status}`, () => {
      const error = new AppError({ status, publicMessage, publicCode });

      assert.strictEqual(error.status, status);
      assert.strictEqual(error.message, publicMessage);
      assert.strictEqual(error.publicMessage, publicMessage);
      assert.strictEqual(error.publicCode, publicCode);
    });
  }

  test('menggunakan pesan dan kode default 4xx yang sama dengan sendError', () => {
    const error = new AppError({ status: 400 });
    const res = createMockResponse();

    sendError(res, { status: 400 });

    assert.strictEqual(error.publicMessage, 'Request failed');
    assert.strictEqual(error.publicCode, 'REQUEST_FAILED');
    assert.strictEqual(error.message, error.publicMessage);
    assert.strictEqual(error.publicMessage, res.body.message);
    assert.strictEqual(error.publicCode, res.body.code);
  });

  test('menerima HTTP 499 sebagai batas atas 4xx', () => {
    const error = new AppError({ status: 499 });

    assert.strictEqual(error.status, 499);
    assert.strictEqual(error.publicMessage, 'Request failed');
    assert.strictEqual(error.publicCode, 'REQUEST_FAILED');
  });
});

describe('AppError — kesalahan server', () => {
  for (const status of [500, 503, 599]) {
    test(`mempertahankan HTTP ${status} dan mengganti detail internal dengan nilai generik`, () => {
      const error = new AppError({
        status,
        publicMessage: 'Demo exception in fixture-only.db',
        publicCode: 'DEMO_INTERNAL_EXCEPTION',
      });

      assert.strictEqual(error.status, status);
      assert.strictEqual(error.message, 'Internal server error');
      assert.strictEqual(error.publicMessage, 'Internal server error');
      assert.strictEqual(error.publicCode, 'INTERNAL_SERVER_ERROR');
    });
  }
});

describe('AppError — parameter tidak valid', () => {
  test('menolak status di luar rentang atau selain bilangan bulat', () => {
    for (const status of [399, 600, 400.5, '400', null]) {
      assert.throws(() => new AppError({ status }), RangeError);
    }
  });

  test('menolak opsi null, array, dan nilai selain objek', () => {
    for (const options of [null, [], 'demo-options', 42, false]) {
      assert.throws(() => new AppError(options), TypeError);
    }
  });

  test('menolak publicMessage yang bukan string', () => {
    for (const publicMessage of [null, 42, false, {}]) {
      assert.throws(() => new AppError({ status: 400, publicMessage }), TypeError);
    }
  });

  test('menolak publicCode yang bukan string', () => {
    for (const publicCode of [null, 42, false, {}]) {
      assert.throws(() => new AppError({ status: 400, publicCode }), TypeError);
    }
  });

  test('menolak pesan kosong atau hanya berisi spasi putih', () => {
    for (const publicMessage of ['', ' \t\n']) {
      assert.throws(() => new AppError({ status: 400, publicMessage }), TypeError);
    }
  });

  test('menolak kode kosong atau hanya berisi spasi putih', () => {
    for (const publicCode of ['', ' \t\n']) {
      assert.throws(() => new AppError({ status: 400, publicCode }), TypeError);
    }
  });

  test('memvalidasi pesan dan kode 5xx sebelum memakai nilai generik', () => {
    assert.throws(
      () => new AppError({ status: 500, publicMessage: null }),
      TypeError,
    );
    assert.throws(
      () => new AppError({ status: 503, publicCode: ' \t' }),
      TypeError,
    );
  });
});

describe('AppError — integrasi dengan sendError', () => {
  test('mengirim AppError 409 sebagai JSON tanpa stack atau properti tambahan', () => {
    const error = new AppError({
      status: 409,
      publicMessage: 'Insufficient stock',
      publicCode: 'INSUFFICIENT_STOCK',
    });
    error.stack = 'AppError: Demo stack\n    at fixture-only.mjs:10:5';
    error.internalDetail = 'demo-error-metadata';

    const res = createMockResponse();
    const result = sendError(res, error);

    assert.strictEqual(result, res);
    assert.strictEqual(res.statusCode, 409);
    assert.deepStrictEqual(res.body, {
      success: false,
      message: 'Insufficient stock',
      code: 'INSUFFICIENT_STOCK',
    });
  });

  test('mengirim AppError 503 dengan body publik generik', () => {
    const error = new AppError({
      status: 503,
      publicMessage: 'Demo exception in fixture-only.db',
      publicCode: 'DEMO_INTERNAL_EXCEPTION',
    });
    error.stack = 'AppError: Demo stack\n    at fixture-only.mjs:20:5';
    error.internalDetail = 'demo-error-metadata';

    const res = createMockResponse();
    const result = sendError(res, error);

    assert.strictEqual(result, res);
    assert.strictEqual(res.statusCode, 503);
    assert.deepStrictEqual(res.body, {
      success: false,
      message: 'Internal server error',
      code: 'INTERNAL_SERVER_ERROR',
    });
  });
});