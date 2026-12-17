import test from 'node:test';
import assert from 'node:assert/strict';

import {
  mapVendorProfile,
  mapAdminVendorListItem,
  mapAdminVendorDetail,
  mapAdminUserListItem,
  mapAdminUserDetail,
} from '../utils/management-mapper.mjs';

const APPROVED_AT = '2026-12-16T08:00:00.123Z';
const CREATED_AT = '2026-12-01T00:00:00Z';

function vendorRow(overrides = {}) {
  return {
    id: 11,
    userId: 21,
    name: 'Demo Equipment',
    address: '  Demo address  ',
    description: '  Equipment supplier  ',
    verificationStatus: 'PENDING',
    verificationEvidence: 'Demo supplier reference',
    verifiedBy: null,
    verifiedAt: null,
    owner: {
      id: 21,
      name: 'Demo Owner',
      email: 'vendor@example.invalid',
      phone: null,
      role: 'VENDOR',
      accountStatus: 'ACTIVE',
    },
    ...overrides,
  };
}

function vendorListRow(overrides = {}) {
  return {
    id: 11,
    name: 'Demo Equipment',
    verificationStatus: 'PENDING',
    owner: {
      id: 21,
      name: 'Demo Owner',
      email: 'vendor@example.invalid',
      accountStatus: 'ACTIVE',
    },
    verifiedAt: null,
    ...overrides,
  };
}

function userRow(overrides = {}) {
  return {
    id: 31,
    name: 'Demo Student',
    email: 'student@example.invalid',
    role: 'STUDENT',
    accountStatus: 'ACTIVE',
    createdAt: CREATED_AT,
    lastLoginAt: null,
    ...overrides,
  };
}

function profileDto() {
  return {
    id: 11,
    name: 'Demo Equipment',
    address: 'Demo address',
    description: 'Equipment supplier',
    verificationStatus: 'PENDING',
    verificationEvidence: 'Demo supplier reference',
    verifiedBy: null,
    verifiedAt: null,
  };
}

test('owner profile emits exactly the profile DTO and normalizes profile text', () => {
  const input = vendorRow({ internalState: 'fixture-private' });
  const before = structuredClone(input);

  assert.deepEqual(mapVendorProfile(input), profileDto());
  assert.deepEqual(input, before);
});

test('admin vendor detail includes the exact owner fields including role', () => {
  const input = vendorRow({
    owner: {
      ...vendorRow().owner,
      phone: '+12025550123',
      passwordHash: 'fixture-secret',
      token_hash: 'fixture-secret',
    },
    submittedAt: CREATED_AT,
  });

  assert.deepEqual(mapAdminVendorDetail(input), {
    ...profileDto(),
    owner: {
      id: 21,
      name: 'Demo Owner',
      email: 'vendor@example.invalid',
      phone: '+12025550123',
      role: 'VENDOR',
      accountStatus: 'ACTIVE',
    },
  });
});

test('admin vendor list accepts its narrow row and excludes private extras', () => {
  const expected = vendorListRow();
  assert.deepEqual(mapAdminVendorListItem(expected), expected);
  const input = vendorListRow({
    owner: { ...expected.owner, role: 'VENDOR', phone: '+12025550123', password_hash: 'fixture-secret' },
    verificationEvidence: 'fixture-private-evidence',
    verifiedBy: 41,
    address: 'fixture-private-address',
    userId: 21,
  });

  assert.deepEqual(mapAdminVendorListItem(input), expected);
});

test('admin user list emits only its public fields', () => {
  const input = userRow({
    phone: 'fixture-private-phone',
    password_hash: 'fixture-secret',
    passwordHash: 'fixture-secret',
    sessionId: 51,
    tokenHash: 'fixture-secret',
  });

  assert.deepEqual(mapAdminUserListItem(input), userRow());
});

test('admin user detail adds phone but excludes credentials and sessions', () => {
  const phone = '+12025550123';
  const input = userRow({
    phone, token_hash: 'fixture-secret', passwordHash: 'fixture-secret', sessions: [{ id: 51 }],
  });

  assert.deepEqual(mapAdminUserDetail(input), { ...userRow(), phone });
  assert.deepEqual(mapAdminUserDetail(userRow({ phone: null })), { ...userRow(), phone: null });
});

test('profile normalizes blank address and description and preserves legacy null evidence', () => {
  for (const text of [null, '', ' \t\n ']) {
    const input = vendorRow({ address: text, description: text, verificationEvidence: null });
    const expected = { ...profileDto(), address: null, description: null, verificationEvidence: null };
    assert.deepEqual(mapVendorProfile(input), expected);
    assert.deepEqual(mapAdminVendorDetail(input), { ...expected, owner: vendorRow().owner });
  }
});

test('owner profile and admin detail both mask recognized legacy evidence without changing the row', () => {
  const verificationEvidence = 'https://example.invalid/reference?access_token=fixture-private-marker';
  const stored = vendorRow({ verificationStatus: 'VERIFIED', verifiedAt: APPROVED_AT, verificationEvidence });
  const expected = {
    ...profileDto(),
    verificationStatus: 'VERIFIED',
    verifiedAt: APPROVED_AT,
    verificationEvidence: null,
  };

  assert.deepEqual(mapVendorProfile(stored), expected);
  assert.deepEqual(mapAdminVendorDetail(stored), { ...expected, owner: stored.owner });
  assert.equal(stored.verificationEvidence, verificationEvidence);
});

test('verified and suspended stores can still display legacy null evidence', () => {
  for (const verificationStatus of ['VERIFIED', 'SUSPENDED']) {
    const fields = {
      verificationStatus, verifiedBy: 41, verifiedAt: APPROVED_AT, verificationEvidence: null,
    };

    assert.deepEqual(mapVendorProfile(vendorRow(fields)), { ...profileDto(), ...fields });
    assert.equal(
      mapAdminVendorListItem(vendorListRow({ verificationStatus, verifiedAt: APPROVED_AT })).verifiedAt,
      APPROVED_AT
    );
  }
});

test('admin detail shows existing role and account state without applying approval eligibility', () => {
  for (const role of ['ADMIN', 'VENDOR', 'STUDENT']) {
    const owner = { ...vendorRow().owner, role, accountStatus: 'SUSPENDED' };
    assert.deepEqual(mapAdminVendorDetail(vendorRow({ owner })).owner, owner);
    assert.equal(mapAdminUserListItem(userRow({ role, accountStatus: 'SUSPENDED' })).role, role);
  }
});

test('all mappers reject malformed row containers and support SQLite-style null prototypes', () => {
  const mappers = [
    mapVendorProfile, mapAdminVendorDetail, mapAdminVendorListItem,
    mapAdminUserListItem, mapAdminUserDetail,
  ];
  for (const map of mappers) {
    for (const row of [null, undefined, [], new Date(0), {}, 'fixture']) {
      assert.throws(() => map(row), TypeError);
    }
  }

  const input = Object.assign(Object.create(null), vendorListRow());
  input.owner = Object.assign(Object.create(null), input.owner);
  assert.deepEqual(mapAdminVendorListItem(input), vendorListRow());
});

test('IDs must be positive safe integers throughout the projection', () => {
  for (const id of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, '11', 11n, NaN]) {
    assert.throws(() => mapVendorProfile(vendorRow({ id })), TypeError);
    assert.throws(() => mapVendorProfile(vendorRow({ userId: id })), TypeError);
    assert.throws(() => mapAdminVendorListItem(vendorListRow({ id })), TypeError);
    assert.throws(() => mapAdminVendorDetail(vendorRow({
      owner: { ...vendorRow().owner, id },
    })), TypeError);
    assert.throws(() => mapAdminUserListItem(userRow({ id })), TypeError);
    assert.throws(() => mapVendorProfile(vendorRow({
      verificationStatus: 'VERIFIED', verifiedAt: APPROVED_AT, verifiedBy: id,
    })), TypeError);
    assert.throws(() => mapAdminVendorDetail(vendorRow({
      verificationStatus: 'SUSPENDED', verifiedAt: null, verifiedBy: id,
    })), { name: 'TypeError', message: 'Invalid management row: verifiedBy' });
  }

  assert.equal(
    mapAdminUserListItem(userRow({ id: Number.MAX_SAFE_INTEGER })).id,
    Number.MAX_SAFE_INTEGER
  );
});

test('full vendor rows require the nested owner to match userId', () => {
  for (const owner of [undefined, null, [], { ...vendorRow().owner, id: 22 }]) {
    assert.throws(() => mapAdminVendorDetail(vendorRow({ owner })), TypeError);
    assert.throws(() => mapVendorProfile(vendorRow({ owner })), TypeError);
  }
});

test('invalid status, role, and required text fail validation', () => {
  assert.throws(() => mapVendorProfile(vendorRow({ verificationStatus: 'verified' })), TypeError);
  assert.throws(() => mapAdminVendorListItem(vendorListRow({ verificationStatus: 'UNKNOWN' })), TypeError);
  assert.throws(() => mapAdminUserListItem(userRow({ role: 'SUPER_ADMIN' })), TypeError);
  assert.throws(() => mapAdminUserListItem(userRow({ accountStatus: 'active' })), TypeError);
  assert.throws(() => mapAdminUserListItem(userRow({ email: '' })), TypeError);
  assert.throws(() => mapVendorProfile(vendorRow({ name: ' \t' })), TypeError);
  assert.throws(() => mapAdminVendorDetail(vendorRow({
    owner: { ...vendorRow().owner, role: 'OWNER' },
  })), TypeError);
  assert.throws(() => mapAdminVendorListItem(vendorListRow({
    owner: { ...vendorListRow().owner, accountStatus: 'UNKNOWN' },
  })), TypeError);
});

test('nullable fields must be present with null or an allowed value', () => {
  for (const field of ['verifiedBy', 'verifiedAt', 'verificationEvidence', 'address', 'description']) {
    const input = vendorRow();
    delete input[field];
    assert.throws(() => mapVendorProfile(input), TypeError);
  }

  assert.throws(() => mapVendorProfile(vendorRow({ address: 123 })), TypeError);
  assert.throws(() => mapVendorProfile(vendorRow({ verificationEvidence: '  ' })), TypeError);
  assert.throws(() => mapVendorProfile(vendorRow({ verificationEvidence: false })), TypeError);
  assert.throws(() => mapAdminUserDetail(userRow()), TypeError);
  assert.throws(() => mapAdminUserDetail(userRow({ phone: 123 })), TypeError);
  assert.throws(() => mapAdminUserListItem(userRow({ lastLoginAt: undefined })), TypeError);
  assert.throws(() => mapAdminVendorDetail(vendorRow({
    owner: { ...vendorRow().owner, phone: undefined },
  })), TypeError);
});

test('UTC timestamps preserve supported precision and reject invalid dates and offsets', () => {
  const lastLoginAt = '2028-02-29T12:00:00.123Z';
  assert.deepEqual(mapAdminUserListItem(userRow({ lastLoginAt })), userRow({ lastLoginAt }));

  for (const value of [
    '2026-02-29T12:00:00Z',
    '2026-12-16T24:00:00Z',
    '2026-12-16T08:00:00+00:00',
    '2026-12-16T08:00:00.12Z',
    '2026-12-16 08:00:00',
    '',
    1760000000,
  ]) {
    assert.throws(() => mapAdminUserListItem(userRow({ createdAt: value })), TypeError);
    assert.throws(() => mapAdminUserListItem(userRow({ lastLoginAt: value })), TypeError);
    assert.throws(() => mapAdminVendorListItem(vendorListRow({
      verificationStatus: 'VERIFIED', verifiedAt: value,
    })), TypeError);
    const input = vendorRow({
      verificationStatus: 'SUSPENDED', verifiedBy: null, verifiedAt: value,
    });
    const invalidTimestamp = { name: 'TypeError', message: 'Invalid management row: verifiedAt' };
    assert.throws(() => mapVendorProfile(input), invalidTimestamp);
    assert.throws(() => mapAdminVendorDetail(input), invalidTimestamp);
  }
});

test('pending and rejected reads preserve stored approval metadata', () => {
  for (const verificationStatus of ['PENDING', 'REJECTED']) {
    assert.equal(mapVendorProfile(vendorRow({ verificationStatus })).verifiedAt, null);
    const fields = { verificationStatus, verifiedBy: 41, verifiedAt: APPROVED_AT };
    const input = vendorRow(fields);
    const expectedProfile = { ...profileDto(), ...fields };
    const listRow = vendorListRow({ verificationStatus, verifiedAt: APPROVED_AT });

    assert.deepEqual(mapVendorProfile(input), expectedProfile);
    assert.deepEqual(mapAdminVendorDetail(input), { ...expectedProfile, owner: input.owner });
    assert.deepEqual(mapAdminVendorListItem(listRow), listRow);
  }
});

test('verified and suspended reads preserve legacy null and partial approval metadata', () => {
  for (const verificationStatus of ['VERIFIED', 'SUSPENDED']) {
    for (const metadata of [
      { verifiedBy: null, verifiedAt: null },
      { verifiedBy: 41, verifiedAt: null },
      { verifiedBy: null, verifiedAt: APPROVED_AT },
    ]) {
      const fields = { verificationStatus, verificationEvidence: null, ...metadata };
      const input = vendorRow(fields);
      const expectedProfile = { ...profileDto(), ...fields };
      const listRow = vendorListRow({ verificationStatus, verifiedAt: metadata.verifiedAt });

      assert.deepEqual(mapVendorProfile(input), expectedProfile);
      assert.deepEqual(mapAdminVendorDetail(input), { ...expectedProfile, owner: input.owner });
      assert.deepEqual(mapAdminVendorListItem(listRow), listRow);
    }
  }
});

test('invalid row errors contain fixed field labels instead of input values', () => {
  assert.throws(
    () => mapVendorProfile(vendorRow({ verificationStatus: 'fixture-private-value' })),
    { name: 'TypeError', message: 'Invalid management row: verificationStatus' }
  );
});