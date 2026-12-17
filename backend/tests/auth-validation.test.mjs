
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  isValidEmail,
  validateLogin,
  validateRegistration,
} from '../utils/auth-validation.mjs';

const email = 'student-demo@event-supply.invalid';
const password = '  fictional-test-value  ';
const form = { email, password, name: 'Demo Student' };

test('public email predicate retains its existing contract', () => {
  assert.equal(isValidEmail(email), true);
  for (const value of [null, 42, 'demo', ' ' + email, email + '\n']) {
    assert.equal(isValidEmail(value), false);
  }
});

test('login preserves spaces and accepts a short legacy password', () => {
  for (const value of [password, ' x ']) {
    assert.deepEqual(validateLogin({ email, password: value }), {
      data: { email, password: value }, errors: [],
    });
  }
});

test('rejects malformed bodies', () => {
  for (const body of [undefined, null, [], 'demo', 42, new Date(0)]) {
    assert.deepEqual(validateLogin(body), {
      data: null, errors: [{ field: 'body', message: 'Request body must be a JSON object' }],
    });
  }
});

test('invalid credentials produce fixed field errors', () => {
  assert.deepEqual(validateLogin({ email: 42, password: { fixture: 'demo-input' } }), {
    data: null,
    errors: [
      { field: 'email', message: 'A valid email is required' },
      { field: 'password', message: 'Password is required' },
    ],
  });
  assert.equal(validateLogin({ email, password: '' }).data, null);
});

test('defaults to STUDENT and accepts explicit STUDENT and VENDOR', () => {
  for (const role of [undefined, 'STUDENT', 'VENDOR']) {
    const body = role === undefined ? form : { ...form, role };
    assert.deepEqual(validateRegistration(body), {
      data: { ...form, role: role ?? 'STUDENT', phone: null }, errors: [],
    });
  }
});

test('rejects ADMIN and unknown roles', () => {
  for (const role of ['ADMIN', 'student', null]) {
    assert.deepEqual(validateRegistration({ ...form, role }), {
      data: null,
      errors: [{ field: 'role', message: 'This role is unavailable for public registration' }],
    });
  }
});

test('rejects internal properties and a client-supplied login role', () => {
  const expected = {
    data: null, errors: [{ field: 'body', message: 'Request contains unsupported fields' }],
  };

  for (const key of ['id', 'userId', 'statusAkun', 'status', 'status_akun', 'verificationStatus']) {
    assert.deepEqual(validateRegistration({ ...form, [key]: 1 }), expected);
    assert.deepEqual(validateLogin({ email, password, [key]: 1 }), expected);
  }

  assert.deepEqual(validateLogin({ email, password, role: 'ADMIN' }), expected);
});

test('normalizes ASCII email and rejects unsupported addresses', () => {
  assert.equal(validateLogin({ email: email.toUpperCase(), password }).data.email, email);
  assert.equal(
    validateLogin({ email: 'ÉDemo@EXAMPLE.INVALID', password }).data.email,
    'Édemo@example.invalid',
  );

  for (const value of [
    'démo@example.invalid', 'a..b@example.invalid',
    'x@-demo.invalid', 'a'.repeat(255) + '@x.invalid',
  ]) {
    assert.equal(validateRegistration({ ...form, email: value }).data, null);
  }
});

test('trims names and validates optional international phone digits', () => {
  const data = validateRegistration({
    ...form, name: ' Demo Student ', phone: '+12025550123',
  }).data;
  assert.equal(data.name, form.name);
  assert.equal(data.phone, '+12025550123');

  for (const change of [{ name: ' ' }, { name: 42 }, { phone: 1234567 }, { phone: 'demo' }]) {
    assert.equal(validateRegistration({ ...form, ...change }).data, null);
  }
});

test('checks minimum code points and maximum UTF-8 bytes separately', () => {
  assert.equal(validateRegistration({ ...form, password: '😀'.repeat(14) }).data, null);

  for (const length of [15, 64]) {
    const value = '😀'.repeat(length);
    assert.equal(validateRegistration({ ...form, password: value }).data.password, value);
  }

  const oversized = '😀'.repeat(64) + 'x';
  assert.equal(validateRegistration({ ...form, password: oversized }).data, null);
  assert.equal(validateLogin({ email, password: oversized }).data, null);
});
