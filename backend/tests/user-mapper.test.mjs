import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  isValidRole,
  mapPublicUser
} from '../utils/user-mapper.mjs';

function createRecord(overrides = {}) {
  return {
    id: 17,
    name: 'Demo Account',
    email: 'account-demo@event-supply.invalid',
    role: 'STUDENT',
    ...overrides,
  };
}

test('memetakan record valid untuk ketiga role resmi', () => {
  for (const role of ['ADMIN', 'VENDOR', 'STUDENT']) {
    const record = createRecord({ role });

    assert.strictEqual(isValidRole(role), true);
    assert.deepStrictEqual(mapPublicUser(record), record);
    assert.notStrictEqual(mapPublicUser(record), record);
  }
});

test('mengeluarkan hash dan semua properti selain empat field publik', () => {
  const record = createRecord({
    password_hash: 'demo-hash-snake',
    passwordHash: 'demo-hash-camel',
    token_hash: 'demo-token-hash-snake',
    tokenHash: 'demo-token-hash-camel',
    statusAkun: 'ACTIVE',
    internalMetadata: { fixture: true },
  });

  assert.deepStrictEqual(
    mapPublicUser(record),
    createRecord()
  );
});

test('menolak record, ID, nama, dan email yang rusak', () => {
  for (const record of [
    null,
    undefined,
    [],
    {},
    createRecord({ id: 0 }),
    createRecord({ id: '17' }),
    createRecord({ id: Number.MAX_SAFE_INTEGER + 1 }),
    createRecord({ name: ' \t' }),
    createRecord({ email: 'not-an-email' }),
  ]) {
    assert.throws(() => mapPublicUser(record), {
      name: 'TypeError',
      message: 'Invalid user record',
    });
  }
});

test('menolak role di luar daftar resmi', () => {
  for (const role of [undefined, 'admin', 'OWNER', 1]) {
    assert.strictEqual(isValidRole(role), false);

    assert.throws(
      () => mapPublicUser(createRecord({ role })),
      TypeError
    );
  }
});