
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  validateCreateVendorProfile,
  validateUpdateVendorProfile,
  validateVendorResubmitBody,
  validateVerificationEvidence,
  validateVerificationStatusBody,
  validateAccountStatusBody,
  validateAdminVendorListQuery,
  validateAdminUserListQuery,
  validateManagementIdParams,
  validateEmptyManagementQuery,
} from '../utils/management-validation.mjs';

function expectValid(result, expected) {
  assert.deepEqual(result, {
    data: expected,
    errors: [],
  });
}

function expectInvalid(result, field) {
  assert.equal(result.data, null);
  assert.ok(result.errors.length > 0);

  if (field !== undefined) {
    assert.ok(
      result.errors.some(error => error.field === field),
      `Expected validation error for ${field}`
    );
  }
}

function profile(overrides = {}) {
  return {
    name: 'Demo Equipment',
    verificationEvidence: 'Demo supplier reference',
    ...overrides,
  };
}

test('create, update and stored evidence validation report the same safe credential error', () => {
  const expected = {
    data: null,
    errors: [{ field: 'verificationEvidence', message: 'Must not contain credentials or access secrets' }],
  };

  for (const verificationEvidence of [
    'Authorization: Bearer fixture-private-marker',
    'password: fixture-private-marker',
    'https://fixture:fixture-private-marker@example.invalid/reference',
    'https://example.invalid/reference?X-Amz-Signature=fixture-private-marker',
    'https://example.invalid/reference#access_token=fixture-private-marker',
    '-----BEGIN PRIVATE KEY----- fixture-private-marker',
  ]) {
    assert.deepEqual(validateCreateVendorProfile(profile({ verificationEvidence })), expected);
    assert.deepEqual(validateUpdateVendorProfile({ verificationEvidence }), expected);
    assert.deepEqual(validateVerificationEvidence(verificationEvidence), expected);
  }
});

test('stored evidence checks share input constraints and preserve valid references', () => {
  for (const verificationEvidence of [null, ' ', 'a'.repeat(2001), 'fixture\u0007reference']) {
    const invalid = validateVerificationEvidence(verificationEvidence);
    expectInvalid(invalid, 'verificationEvidence');
    assert.deepEqual(validateCreateVendorProfile(profile({ verificationEvidence })), invalid);
    assert.deepEqual(validateUpdateVendorProfile({ verificationEvidence }), invalid);
  }

  const verificationEvidence = 'https://example.invalid/reference?record=42';
  const input = `  ${verificationEvidence}  `;
  expectValid(validateVerificationEvidence(input), { verificationEvidence });
  expectValid(validateUpdateVendorProfile({ verificationEvidence: input }), { verificationEvidence });
  expectValid(validateUpdateVendorProfile({ description: 'Fixture note' }), { description: 'Fixture note' });
});

// 01
test('create profile accepts required fields only', () => {
  expectValid(
    validateCreateVendorProfile(profile()),
    {
      name: 'Demo Equipment',
      verificationEvidence: 'Demo supplier reference',
      address: null,
      description: null,
    }
  );
});

// 02
test('create profile trims text fields', () => {
  expectValid(
    validateCreateVendorProfile({
      name: ' Demo Equipment ',
      address: ' Demo address ',
      description: ' Equipment supplier ',
      verificationEvidence: ' Demo reference ',
    }),
    {
      name: 'Demo Equipment',
      address: 'Demo address',
      description: 'Equipment supplier',
      verificationEvidence: 'Demo reference',
    }
  );
});

// 03
test('create profile requires name and evidence', () => {
  const result = validateCreateVendorProfile({});

  expectInvalid(result, 'name');
  expectInvalid(result, 'verificationEvidence');
});

// 04
test('required profile strings reject invalid values', () => {
  for (const field of [
    'name',
    'verificationEvidence',
  ]) {
    for (const value of [
      null,
      '',
      '   ',
      123,
      true,
      [],
      {},
    ]) {
      expectInvalid(
        validateCreateVendorProfile(
          profile({ [field]: value })
        ),
        field
      );
    }
  }
});

// 05
test('profile accepts exact text length boundaries', () => {
  const input = {
    name: 'a'.repeat(120),
    address: 'a'.repeat(500),
    description: 'a'.repeat(2000),
    verificationEvidence: 'a'.repeat(2000),
  };

  expectValid(
    validateCreateVendorProfile(input),
    input
  );

  const unicodeName = '😀'.repeat(120);

  assert.deepEqual(
    validateCreateVendorProfile(
      profile({ name: unicodeName })
    ).errors,
    []
  );
});

// 06
test('profile rejects excessive text lengths', () => {
  const maximums = {
    name: 120,
    address: 500,
    description: 2000,
    verificationEvidence: 2000,
  };

  for (const [field, limit] of Object.entries(maximums)) {
    expectInvalid(
      validateCreateVendorProfile(
        profile({
          [field]: 'a'.repeat(limit + 1),
        })
      ),
      field
    );
  }
});

// 07
test('nullable fields normalize blank strings to null', () => {
  for (const value of [
    null,
    '',
    '   ',
    '\t\n',
  ]) {
    expectValid(
      validateCreateVendorProfile(
        profile({
          address: value,
          description: value,
        })
      ),
      {
        ...profile(),
        address: null,
        description: null,
      }
    );
  }
});

// 08
test('profile rejects unsafe control characters', () => {
  for (const field of [
    'name',
    'address',
    'description',
    'verificationEvidence',
  ]) {
    expectInvalid(
      validateCreateVendorProfile(
        profile({
          [field]: 'Invalid\u0000value',
        })
      ),
      field
    );
  }

  expectInvalid(
    validateCreateVendorProfile(
      profile({ name: 'Line 1\nLine 2' })
    ),
    'name'
  );

  expectValid(
    validateUpdateVendorProfile({
      description: 'Line 1\nLine 2',
    }),
    {
      description: 'Line 1\nLine 2',
    }
  );
});

// 09
test('profile rejects client-controlled governance fields', () => {
  for (const field of [
    'id',
    'userId',
    'ownerId',
    'verificationStatus',
    'verifiedBy',
    'verifiedAt',
    'accountStatus',
    'role',
  ]) {
    expectInvalid(
      validateCreateVendorProfile(
        profile({ [field]: 'invalid' })
      ),
      field
    );

    expectInvalid(
      validateUpdateVendorProfile({
        [field]: 'invalid',
      }),
      field
    );
  }
});

// 10
test('profile rejects non-object request bodies', () => {
  for (const value of [
    null,
    undefined,
    [],
    'invalid',
    42,
    new Date(),
  ]) {
    expectInvalid(
      validateCreateVendorProfile(value),
      'body'
    );

    expectInvalid(
      validateUpdateVendorProfile(value),
      'body'
    );
  }
});

// 11
test('partial profile updates preserve omitted fields', () => {
  expectValid(
    validateUpdateVendorProfile({
      description: ' Updated description ',
    }),
    {
      description: 'Updated description',
    }
  );
});

// 12
test('empty profile patch is rejected', () => {
  expectInvalid(
    validateUpdateVendorProfile({}),
    'body'
  );
});

// 13
test('partial profile update can clear nullable fields', () => {
  expectValid(
    validateUpdateVendorProfile({
      address: ' ',
      description: null,
    }),
    {
      address: null,
      description: null,
    }
  );
});

// 14
test('partial profile update cannot clear required fields', () => {
  expectInvalid(
    validateUpdateVendorProfile({ name: null }),
    'name'
  );

  expectInvalid(
    validateUpdateVendorProfile({
      verificationEvidence: ' ',
    }),
    'verificationEvidence'
  );
});

// 15
test('resubmission accepts only an empty object', () => {
  expectValid(
    validateVendorResubmitBody({}),
    {}
  );

  expectInvalid(
    validateVendorResubmitBody({
      verificationEvidence: 'Demo reference',
    }),
    'verificationEvidence'
  );

  expectInvalid(
    validateVendorResubmitBody(null),
    'body'
  );
});

// 16
test('verification validator recognizes defined statuses', () => {
  for (const verificationStatus of [
    'PENDING',
    'VERIFIED',
    'REJECTED',
    'SUSPENDED',
  ]) {
    expectValid(
      validateVerificationStatusBody({
        verificationStatus,
      }),
      { verificationStatus }
    );
  }
});

// 17
test('verification rejects unsupported values and fields', () => {
  for (const value of [
    'APPROVED',
    'verified',
    null,
    [],
    1,
  ]) {
    expectInvalid(
      validateVerificationStatusBody({
        verificationStatus: value,
      }),
      'verificationStatus'
    );
  }

  for (const field of [
    'reason',
    'expectedVersion',
    'verifiedBy',
  ]) {
    expectInvalid(
      validateVerificationStatusBody({
        verificationStatus: 'VERIFIED',
        [field]: 'invalid',
      }),
      field
    );
  }

  expectInvalid(
    validateVerificationStatusBody({}),
    'verificationStatus'
  );
});

// 18
test('account status validator enforces request shape', () => {
  for (const accountStatus of [
    'ACTIVE',
    'SUSPENDED',
  ]) {
    expectValid(
      validateAccountStatusBody({ accountStatus }),
      { accountStatus }
    );
  }

  expectInvalid(
    validateAccountStatusBody({
      accountStatus: 'DELETED',
    }),
    'accountStatus'
  );

  expectInvalid(
    validateAccountStatusBody({
      accountStatus: 'SUSPENDED',
      reason: 'Demo reason',
    }),
    'reason'
  );

  expectInvalid(
    validateAccountStatusBody({}),
    'accountStatus'
  );
});

// 19
test('admin queries apply pagination defaults', () => {
  for (const validate of [
    validateAdminVendorListQuery,
    validateAdminUserListQuery,
  ]) {
    expectValid(validate({}), {
      page: 1,
      limit: 20,
    });
  }
});

// 20
test('vendor list accepts combined filters', () => {
  expectValid(
    validateAdminVendorListQuery({
      search: ' Equipment ',
      verificationStatus: 'PENDING',
      accountStatus: 'ACTIVE',
      page: '2',
      limit: '50',
    }),
    {
      search: 'Equipment',
      verificationStatus: 'PENDING',
      accountStatus: 'ACTIVE',
      page: 2,
      limit: 50,
    }
  );
});

// 21
test('user list accepts role and account filters', () => {
  expectValid(
    validateAdminUserListQuery({
      role: 'STUDENT',
      accountStatus: 'SUSPENDED',
      search: ' Demo ',
    }),
    {
      role: 'STUDENT',
      accountStatus: 'SUSPENDED',
      search: 'Demo',
      page: 1,
      limit: 20,
    }
  );
});

// 22
test('admin list rejects unknown or malformed filters', () => {
  for (const validate of [
    validateAdminVendorListQuery,
    validateAdminUserListQuery,
  ]) {
    for (const field of [
      'sort',
      'pageSize',
      'id',
      'expectedVersion',
    ]) {
      expectInvalid(
        validate({ [field]: '1' }),
        field
      );
    }

    for (const value of [
      '',
      '  ',
      'a'.repeat(101),
      'a\u0000b',
      ['first', 'second'],
      {},
    ]) {
      expectInvalid(
        validate({ search: value }),
        'search'
      );
    }

    expectInvalid(validate(null), 'query');

    expectInvalid(
      validate({
        accountStatus: 'active',
      }),
      'accountStatus'
    );
  }

  expectInvalid(
    validateAdminVendorListQuery({
      role: 'VENDOR',
    }),
    'role'
  );

  expectInvalid(
    validateAdminUserListQuery({
      verificationStatus: 'VERIFIED',
    }),
    'verificationStatus'
  );
});

// 23
test('pagination rejects malformed and excessive values', () => {
  for (const validate of [
    validateAdminVendorListQuery,
    validateAdminUserListQuery,
  ]) {
    for (const field of ['page', 'limit']) {
      for (const value of [
        '0',
        '-1',
        '1.5',
        '01',
        '+1',
        ' 1 ',
        '1e2',
        '9007199254740992',
        ['1', '2'],
        null,
        1,
      ]) {
        expectInvalid(
          validate({ [field]: value }),
          field
        );
      }
    }

    expectInvalid(
      validate({ page: '10001' }),
      'page'
    );

    expectInvalid(
      validate({ limit: '101' }),
      'limit'
    );

    expectValid(
      validate({
        page: '10000',
        limit: '100',
      }),
      {
        page: 10000,
        limit: 100,
      }
    );
  }
});

// 24
test('management ID parameters require safe integers', () => {
  expectValid(
    validateManagementIdParams({ id: '1' }),
    { id: 1 }
  );

  expectValid(
    validateManagementIdParams({
      id: '9007199254740991',
    }),
    {
      id: Number.MAX_SAFE_INTEGER,
    }
  );

  for (const id of [
    undefined,
    '',
    '0',
    '-1',
    '1.5',
    '01',
    'VND-001',
    '9007199254740992',
    [],
    null,
    1,
  ]) {
    expectInvalid(
      validateManagementIdParams({ id }),
      'id'
    );
  }

  expectInvalid(
    validateManagementIdParams({
      id: '1',
      userId: '2',
    }),
    'userId'
  );
});

// 25
test('empty query validation rejects unexpected parameters', () => {
  expectValid(
    validateEmptyManagementQuery({}),
    {}
  );

  expectValid(
    validateEmptyManagementQuery(
      Object.create(null)
    ),
    {}
  );

  expectInvalid(
    validateEmptyManagementQuery({
      search: 'Demo',
    }),
    'search'
  );

  expectInvalid(
    validateEmptyManagementQuery(null),
    'query'
  );
});
