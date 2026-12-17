import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getRoleHomePath } from '../../src/auth/roleRoutes.js';

test('role home fallback routes each supported role to its own area', () => {
  assert.equal(getRoleHomePath('STUDENT'), '/marketplace');
  assert.equal(getRoleHomePath('VENDOR'), '/vendor');
  assert.equal(getRoleHomePath('ADMIN'), '/admin');
  assert.equal(getRoleHomePath(undefined), '/login');
  assert.equal(getRoleHomePath('UNKNOWN'), '/login');
});
