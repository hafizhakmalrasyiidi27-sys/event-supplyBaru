import test from 'node:test';
import assert from 'node:assert/strict';

import {
  validateProductListQuery as list,
  validateIdParams as id,
  validateEmptyQuery as empty,
  validatePriceEstimateQuery as estimate,
  validateEstimateForProduct as semantic,
} from '../utils/marketplace-validation.mjs';

function invalid(output, field) {
  assert.equal(output.data, null);
  assert.ok(output.errors.some(error => error.field === field));
}

const now = new Date('2026-12-16T17:00:00Z'); // 17 Dec, 00:00 WIB
const product = transactionType => ({ transactionType, minOrder: 2 });
const check = (query, type) => semantic(query, product(type), { now });

test('list defaults', () => {
  assert.deepEqual(list({}), {
    data: { sort: 'newest', page: 1, limit: 20 },
    errors: [],
  });
});

test('list accepts combined filters and converts integers', () => {
  assert.deepEqual(list({
    search: ' Kit ',
    categoryId: '1',
    vendorId: '2',
    transactionType: 'RENTAL',
    mechanism: 'RFQ',
    sort: 'price_desc',
    page: '2',
    limit: '100',
  }).data, {
    search: 'Kit',
    categoryId: 1,
    vendorId: 2,
    transactionType: 'RENTAL',
    mechanism: 'RFQ',
    sort: 'price_desc',
    page: 2,
    limit: 100,
  });
});

test('null prototype query is accepted', () => {
  assert.equal(
    list(Object.assign(Object.create(null), { page: '2' })).data.page,
    2
  );
});

test('rejects invalid query shapes', () => {
  for (const input of [null, undefined, [], 'x', new Date()]) {
    invalid(list(input), 'query');
  }
});

test('rejects unsupported and nested query keys', () => {
  for (const input of [
    { extra: 'x' },
    { 'page[x]': '2' },
    { 'search[]': 'x' },
  ]) {
    invalid(list(input), 'query');
  }
});

test('rejects repeated and nested supported values', () => {
  invalid(list({ page: ['1', '2'] }), 'page');
  invalid(list({ search: { x: 'kit' } }), 'search');
  invalid(list({ sort: ['newest'] }), 'sort');
});

test('rejects invalid integer spellings and unsafe values', () => {
  for (const value of [
    '0', '-1', '+1', '1.0', '1e2', '01', ' 1',
    '1\n', '', '9007199254740992', 1,
  ]) {
    invalid(list({ categoryId: value }), 'categoryId');
  }
});

test('validates pagination limits', () => {
  invalid(list({ page: '10001' }), 'page');
  invalid(list({ limit: '101' }), 'limit');

  assert.equal(
    list({ page: '10000', limit: '100' }).data.page,
    10000
  );
});

test('validates enums', () => {
  invalid(list({ transactionType: 'GOODS' }), 'transactionType');
  invalid(list({ mechanism: 'FIXED' }), 'mechanism');
  invalid(list({ sort: 'name' }), 'sort');
});

test('search preserves literal wildcard characters', () => {
  assert.equal(
    list({ search: "  %_\\'  " }).data.search,
    "%_\\'"
  );
});

test('search rejects blank, control and oversized input', () => {
  for (const search of [
    '', '   ', 'kit\0', '\tkit', 'a'.repeat(101),
  ]) {
    invalid(list({ search }), 'search');
  }

  assert.equal(
    list({ search: '😀'.repeat(100) }).errors.length,
    0
  );
});

test('path ID accepts safe decimal and rejects invalid values', () => {
  assert.equal(
    id({ id: '9007199254740991' }).data.id,
    Number.MAX_SAFE_INTEGER
  );

  for (const value of [
    '0', '1e2', '01', '1\n', '9007199254740992',
  ]) {
    invalid(id({ id: value }), 'id');
  }

  invalid(id({}), 'id');
});

test('no-query routes reject parameters', () => {
  assert.deepEqual(empty({}), { data: {}, errors: [] });
  invalid(empty({ page: '1' }), 'query');
});

test('estimate requires positive quantity', () => {
  invalid(estimate({}), 'qty');
  invalid(estimate({ qty: '0' }), 'qty');

  assert.deepEqual(
    estimate({ qty: '75' }).data,
    { qty: 75 }
  );
});

test('estimate rejects unknown and repeated parameters', () => {
  invalid(
    estimate({ qty: '2', serviceScheduledAt: 'x' }),
    'query'
  );

  invalid(estimate({ qty: ['2', '3'] }), 'qty');
});

test('strict Gregorian dates including leap years', () => {
  for (const date of [
    '0000-01-01',
    '2026-02-29',
    '2026-04-31',
    '2026-2-01',
    '2026-12-17\0',
    '2026-12-17\n',
    '2026-13-01',
  ]) {
    invalid(
      estimate({ qty: '2', rentalStartDate: date }),
      'rentalStartDate'
    );
  }

  for (const date of [
    '0001-01-01', '2028-02-29', '9999-12-31',
  ]) {
    assert.equal(
      estimate({ qty: '2', rentalStartDate: date }).errors.length,
      0
    );
  }
});

test('semantic minimum order applies to all types', () => {
  for (const type of ['PURCHASE', 'RENTAL', 'SERVICE']) {
    invalid(check({ qty: 1 }, type), 'qty');
  }
});

test('purchase and service have null rental days', () => {
  for (const type of ['PURCHASE', 'SERVICE']) {
    assert.deepEqual(
      check({ qty: 2 }, type).data,
      { qty: 2, rentalDays: null }
    );
  }
});

test('non-rental rejects rental fields', () => {
  for (const type of ['PURCHASE', 'SERVICE']) {
    invalid(
      check({ qty: 2, rentalStartDate: '2026-12-17' }, type),
      'rentalStartDate'
    );
  }
});

test('rental requires both dates', () => {
  const out = check({ qty: 2 }, 'RENTAL');

  invalid(out, 'rentalStartDate');
  invalid(out, 'rentalEndDate');
});

test('rental uses half-open calendar interval', () => {
  for (const [end, days] of [
    ['2026-12-18', 1],
    ['2026-12-20', 3],
  ]) {
    assert.equal(
      check({
        qty: 2,
        rentalStartDate: '2026-12-17',
        rentalEndDate: end,
      }, 'RENTAL').data.rentalDays,
      days
    );
  }
});

test('WIB midnight and past start validation', () => {
  invalid(check({
    qty: 2,
    rentalStartDate: '2026-12-16',
    rentalEndDate: '2026-12-18',
  }, 'RENTAL'), 'rentalStartDate');

  assert.equal(check({
    qty: 2,
    rentalStartDate: '2026-12-17',
    rentalEndDate: '2026-12-18',
  }, 'RENTAL').errors.length, 0);
});

test('rental rejects equal or reversed dates', () => {
  for (const end of ['2026-12-17', '2026-12-16']) {
    invalid(check({
      qty: 2,
      rentalStartDate: '2026-12-17',
      rentalEndDate: end,
    }, 'RENTAL'), 'rentalEndDate');
  }
});

test('invalid internal product data is not a client validation error', () => {
  assert.throws(
    () => semantic({ qty: 2 }, {
      transactionType: 'GOODS',
      minOrder: 1,
    }),
    TypeError
  );

  assert.throws(
    () => semantic({ qty: 2 }, {
      transactionType: 'PURCHASE',
      minOrder: 0,
    }),
    TypeError
  );
});