import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isUnauthorizedError } from '../../src/auth/authErrors.js';

test('session errors treat all HTTP 401 responses as unauthorized', () => {
  assert.equal(isUnauthorizedError({ status: 401, code: 'SESSION_EXPIRED' }), true);
  assert.equal(isUnauthorizedError({ code: 'UNAUTHORIZED' }), true);
  assert.equal(isUnauthorizedError({ status: 403, code: 'FORBIDDEN' }), false);
  assert.equal(isUnauthorizedError({ status: 500, code: 'INTERNAL_ERROR' }), false);
});
