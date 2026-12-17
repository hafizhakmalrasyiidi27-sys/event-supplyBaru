import assert from 'node:assert/strict';
import { test } from 'node:test';

import { requireRoles } from '../middleware/rbac.mjs';
import { AppError } from '../utils/app-error.mjs';

function runAuthorization(allowedRoles, auth) {
  const calls = [];
  const headers = new Map();
  const nextResult = Symbol('next result');

  const req = {
    auth,
    body: { role: 'ADMIN' },
    query: { role: 'ADMIN' },
    headers: { 'x-role': 'ADMIN' },
  };

  const res = {
    set(name, value) {
      headers.set(name, value);
      return this;
    },
  };

  const result = requireRoles(...allowedRoles)(
    req,
    res,
    (...args) => {
      calls.push(args);
      return nextResult;
    }
  );

  assert.strictEqual(result, nextResult);
  assert.strictEqual(calls.length, 1);

  return {
    args: calls[0],
    headers
  };
}

for (const role of ['ADMIN', 'VENDOR', 'STUDENT']) {
  test(`mengizinkan ${role} jika tercantum pada konfigurasi`, () => {
    const { args, headers } = runAuthorization([role], {
      userId: 17,
      sessionId: 23,
      role,
    });

    assert.deepStrictEqual(args, []);
    assert.strictEqual(headers.size, 0);
  });
}

test('mendukung lebih dari satu role yang diizinkan', () => {
  for (const role of ['ADMIN', 'VENDOR']) {
    const { args } = runAuthorization(
      ['ADMIN', 'VENDOR'],
      {
        userId: 17,
        sessionId: 23,
        role,
      }
    );

    assert.deepStrictEqual(args, []);
  }
});

test('menolak role yang tidak diizinkan dan mengabaikan klaim dari request', () => {
  for (const [allowedRole, role] of [
    ['ADMIN', 'STUDENT'],
    ['ADMIN', 'VENDOR'],
    ['VENDOR', 'ADMIN'],
  ]) {
    const { args, headers } = runAuthorization(
      [allowedRole],
      {
        userId: 17,
        sessionId: 23,
        role,
      }
    );

    assert.strictEqual(args.length, 1);

    const [error] = args;

    assert.ok(error instanceof AppError);
    assert.strictEqual(error.status, 403);
    assert.strictEqual(error.publicMessage, 'Access denied');
    assert.strictEqual(error.publicCode, 'FORBIDDEN');
    assert.strictEqual(headers.size, 0);
  }
});

test('mengirim 401 untuk konteks hilang atau rusak', () => {
  for (const auth of [
    undefined,
    null,
    [],
    { role: 'ADMIN' },
    { userId: 17, sessionId: 23, role: 'OWNER' },
    { userId: 0, sessionId: 23, role: 'ADMIN' },
    { userId: 17, sessionId: '23', role: 'ADMIN' },
  ]) {
    const { args, headers } = runAuthorization(
      ['ADMIN'],
      auth
    );

    assert.strictEqual(args.length, 1);

    const [error] = args;

    assert.ok(error instanceof AppError);
    assert.strictEqual(error.status, 401);
    assert.strictEqual(error.publicCode, 'UNAUTHORIZED');

    assert.strictEqual(
      headers.get('WWW-Authenticate'),
      'Bearer'
    );
  }
});

test('menolak konfigurasi kosong dan role yang tidak dikenal', () => {
  assert.throws(
    () => requireRoles(),
    TypeError
  );

  assert.throws(
    () => requireRoles('ADMIN', 'OWNER'),
    TypeError
  );

  assert.throws(
    () => requireRoles('admin'),
    TypeError
  );
});