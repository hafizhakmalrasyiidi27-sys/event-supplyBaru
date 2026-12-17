import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  sendSuccess,
  sendError,
  sendValidationError,
} from '../utils/response.mjs';

/*
 * backend/tests/response.test.mjs
 *
 * Jalankan dari root proyek di PowerShell
 * node --test .\backend\tests\response.test.mjs
 *
 * Pengujian belum dijalankan di sesi ini.
 *
 * Temuan saat merancang tes
 * - Pesan dan kode 4xx serta pesan validasi diteruskan ke klien. Controller
 *   perlu memilih nilai yang aman dan menghindari detail exception mentah.
 * - Penyaringan hash bekerja berdasarkan nama properti. Jika nilai hash
 *   disalin ke properti lain atau disisipkan ke pesan, nilainya bisa terkirim.
 * - Array validasi dengan indeks kosong bisa menghasilkan item null saat
 *   dikirim sebagai JSON karena Array.map() melewati indeks tersebut.
 */

// Mock mencatat urutan dan argumen pemanggilan. Setiap metode mengembalikan
// objek yang sama agar pemanggilan berantai berperilaku seperti pada Express.
function createMockResponse() {
  return {
    calls: [],
    status(statusCode) {
      this.calls.push(['status', statusCode]);
      return this;
    },
    json(body) {
      this.calls.push(['json', body]);
      return this;
    },
    end(...args) {
      this.calls.push(['end', ...args]);
      return this;
    },
  };
}

function assertJsonResponse(res, result, status, body) {
  assert.strictEqual(result, res);
  assert.deepStrictEqual(res.calls, [
    ['status', status],
    ['json', body],
  ]);
}

function assertRejected(send, options, expectedError) {
  const res = createMockResponse();

  assert.throws(() => send(res, options), expectedError);
  assert.deepStrictEqual(res.calls, []);
}

// Grup sukses memeriksa status, body, data autentikasi fiktif, dan penyaringan hash.
describe('sendSuccess', () => {
  test('mengirim HTTP 200 dengan pesan dan data default', () => {
    const res = createMockResponse();

    const result = sendSuccess(res);

    assertJsonResponse(res, result, 200, {
      success: true,
      message: 'Request completed successfully',
      data: {},
    });
  });

  test('mengirim HTTP 201 dengan pesan dan data yang diberikan', () => {
    const res = createMockResponse();

    const result = sendSuccess(res, {
      status: 201,
      message: 'Product created',
      data: { id: 'product-demo-01', name: 'Demo Folding Table' },
    });

    assertJsonResponse(res, result, 201, {
      success: true,
      message: 'Product created',
      data: { id: 'product-demo-01', name: 'Demo Folding Table' },
    });
  });

  test('mengakhiri HTTP 204 tanpa body meskipun data diberikan', () => {
    const res = createMockResponse();

    const result = sendSuccess(res, {
      status: 204,
      data: { id: 'product-demo-01' },
    });

    assert.strictEqual(result, res);
    assert.deepStrictEqual(res.calls, [['status', 204], ['end']]);
  });

  test('mempertahankan data.token dan field publik data.user', () => {
    const res = createMockResponse();

    const result = sendSuccess(res, {
      data: {
        token: 'dummy-token-for-unit-test-only',
        user: {
          id: 'user-demo-01',
          role: 'STUDENT',
          password_hash: 'dummy-password-hash',
          token_hash: 'dummy-token-hash',
        },
      },
    });

    assertJsonResponse(res, result, 200, {
      success: true,
      message: 'Request completed successfully',
      data: {
        token: 'dummy-token-for-unit-test-only',
        user: { id: 'user-demo-01', role: 'STUDENT' },
      },
    });
  });

  test('menghapus kedua properti hash dari objek bertingkat dan array', () => {
    const res = createMockResponse();

    const result = sendSuccess(res, {
      data: {
        details: {
          label: 'Demo',
          password_hash: 'dummy-nested-password-hash',
          token_hash: 'dummy-nested-token-hash',
        },
        items: [
          {
            id: 'item-demo-01',
            password_hash: 'dummy-array-password-hash',
            token_hash: 'dummy-array-token-hash',
          },
        ],
      },
    });

    assertJsonResponse(res, result, 200, {
      success: true,
      message: 'Request completed successfully',
      data: {
        details: { label: 'Demo' },
        items: [{ id: 'item-demo-01' }],
      },
    });
  });

  test('menolak status di luar rentang 2xx atau dengan tipe yang salah', () => {
    for (const status of [199, 300, 200.5, '200']) {
      assertRejected(sendSuccess, { status }, RangeError);
    }
  });

  test('menolak pesan yang bukan string', () => {
    for (const message of [42, null, { text: 'Demo' }]) {
      assertRejected(sendSuccess, { message }, TypeError);
    }
  });
});

// Grup kesalahan memeriksa pesan dan kode publik 4xx serta respons generik 5xx.
describe('sendError', () => {
  const clientErrors = [
    { status: 400, message: 'Invalid request', code: 'BAD_REQUEST' },
    { status: 401, message: 'Authentication required', code: 'UNAUTHORIZED' },
    { status: 403, message: 'Access denied', code: 'FORBIDDEN' },
    { status: 404, message: 'Resource not found', code: 'RESOURCE_NOT_FOUND' },
    { status: 409, message: 'Resource already exists', code: 'RESOURCE_CONFLICT' },
  ];

  for (const { status, message, code } of clientErrors) {
    test(`mengirim pesan dan kode publik untuk HTTP ${status}`, () => {
      const res = createMockResponse();

      const result = sendError(res, {
        status,
        publicMessage: message,
        publicCode: code,
      });

      assertJsonResponse(res, result, status, {
        success: false,
        message,
        code,
      });
    });
  }

  test('mengirim HTTP 500 secara default', () => {
    const res = createMockResponse();

    const result = sendError(res);

    assertJsonResponse(res, result, 500, {
      success: false,
      message: 'Internal server error',
      code: 'INTERNAL_SERVER_ERROR',
    });
  });

  for (const status of [500, 503]) {
    test(`mengirim respons generik untuk HTTP ${status} tanpa detail internal`, () => {
      const res = createMockResponse();

      const result = sendError(res, {
        status,
        publicMessage: 'Demo exception for fixture-only.db at demo-handler.mjs:10',
        publicCode: 'DEMO_INTERNAL_DETAIL',
      });

      assertJsonResponse(res, result, status, {
        success: false,
        message: 'Internal server error',
        code: 'INTERNAL_SERVER_ERROR',
      });
    });
  }

  test('menolak status di luar rentang 4xx–5xx atau dengan tipe yang salah', () => {
    for (const status of [399, 600, 404.5, '404']) {
      assertRejected(sendError, { status }, RangeError);
    }
  });

  test('menolak pesan atau kode 4xx yang bukan string', () => {
    assertRejected(sendError, { status: 400, publicMessage: 42 }, TypeError);
    assertRejected(sendError, { status: 404, publicCode: null }, TypeError);
  });
});

// Grup validasi memeriksa default 400, pilihan 422, dan bentuk setiap item.
describe('sendValidationError', () => {
  test('mengirim HTTP 400 dengan struktur VALIDATION_ERROR secara default', () => {
    const res = createMockResponse();

    const result = sendValidationError(res, {
      errors: [{ field: 'email', message: 'Email is required' }],
    });

    assertJsonResponse(res, result, 400, {
      success: false,
      message: 'Validation failed',
      code: 'VALIDATION_ERROR',
      errors: [{ field: 'email', message: 'Email is required' }],
    });
  });

  test('menerima HTTP 422 dan hanya menyertakan field serta message', () => {
    const res = createMockResponse();

    const result = sendValidationError(res, {
      status: 422,
      errors: [
        {
          field: 'quantity',
          message: 'Quantity must be at least 1',
          internalDetail: 'demo-validation-metadata',
        },
        {
          field: 'name',
          message: 'Name is required',
          receivedValue: 'demo-input',
        },
      ],
    });

    assertJsonResponse(res, result, 422, {
      success: false,
      message: 'Validation failed',
      code: 'VALIDATION_ERROR',
      errors: [
        { field: 'quantity', message: 'Quantity must be at least 1' },
        { field: 'name', message: 'Name is required' },
      ],
    });
  });

  test('menolak status selain bilangan 400 atau 422', () => {
    for (const status of [200, 401, 500, '422']) {
      assertRejected(sendValidationError, { status }, RangeError);
    }
  });

  test('menolak errors yang bukan array', () => {
    for (const errors of [null, {}, 'demo-error']) {
      assertRejected(sendValidationError, { errors }, TypeError);
    }
  });

  test('menolak item yang kosong, kehilangan properti, atau salah tipe', () => {
    const malformedItems = [
      null,
      {},
      { field: 'email' },
      { message: 'Email is required' },
      { field: 42, message: 'Email is required' },
      { field: 'email', message: false },
    ];

    for (const item of malformedItems) {
      assertRejected(sendValidationError, { errors: [item] }, TypeError);
    }
  });

  // TEST TAMBAHAN
  test('menolak array validasi dengan indeks kosong', () => {
    assertRejected(
      sendValidationError,
      { errors: new Array(1) },
      TypeError,
    );
  });
});