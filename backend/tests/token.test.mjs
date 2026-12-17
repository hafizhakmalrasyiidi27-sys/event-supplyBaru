import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

import {
  generateToken,
  hashToken,
  parseBearerToken
} from '../utils/token.mjs';

const fixtureToken = Buffer.alloc(32, 7)
  .toString('base64url');

test('menghasilkan token base64url kanonik dari 32 byte', () => {
  const token = generateToken();
  const bytes = Buffer.from(token, 'base64url');

  assert.strictEqual(token.length, 43);
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.strictEqual(bytes.length, 32);
  assert.strictEqual(bytes.toString('base64url'), token);
});

test('panggilan terpisah menghasilkan token independen', () => {
  assert.notStrictEqual(generateToken(), generateToken());
});

test('hash token deterministik dan dihitung dari teks token', () => {
  const expected = createHash('sha256')
    .update(Buffer.from(fixtureToken, 'utf8'))
    .digest('hex');

  assert.match(expected, /^[a-f0-9]{64}$/);
  assert.strictEqual(hashToken(fixtureToken), expected);
  assert.strictEqual(hashToken(fixtureToken), expected);
});

test('hash menolak tipe, panjang, dan encoding yang tidak valid', () => {
  const nonCanonical = `${fixtureToken.slice(0, -1)}B`;

  for (const token of [
    null,
    42,
    '',
    `${fixtureToken}=`,
    nonCanonical
  ]) {
    assert.throws(() => hashToken(token), {
      name: 'TypeError',
      message: 'Invalid token format',
    });
  }
});

test('parser menerima tepat satu kredensial Bearer yang valid', () => {
  assert.strictEqual(
    parseBearerToken(`Bearer ${fixtureToken}`),
    fixtureToken
  );

  assert.strictEqual(
    parseBearerToken(`bEaReR  ${fixtureToken}`),
    fixtureToken
  );
});

test('parser menolak header hilang, rusak, atau ambigu', () => {
  for (const header of [
    undefined,
    null,
    '',
    'Bearer',
    `Basic ${fixtureToken}`,
    `Bearer\t${fixtureToken}`,
    `Bearer ${fixtureToken}\n`,
    `Bearer ${fixtureToken}=`,
    `Bearer ${fixtureToken}, Bearer ${fixtureToken}`,
    `Bearer ${fixtureToken} ${fixtureToken}`,
    [`Bearer ${fixtureToken}`],
  ]) {
    assert.strictEqual(parseBearerToken(header), null);
  }
});