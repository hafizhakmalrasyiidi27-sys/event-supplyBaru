import { createHmac, timingSafeEqual } from 'node:crypto';

import { AppError } from './app-error.mjs';
import { requireManagementValidation } from './management-validation.mjs';

const ENTITY_TAG = /^(?:W\/)?"[\x21\x23-\x7E\x80-\xFF]*"$/;

export function createVendorReviewTag(environment) {
  const encodedKey = environment?.AV39_ETAG_KEY;
  const epoch = environment?.AV39_ETAG_EPOCH;
  if (typeof encodedKey !== 'string' || !/^[A-Za-z0-9_-]+$/.test(encodedKey) ||
      typeof epoch !== 'string' || epoch.length === 0 || epoch !== epoch.trim() || /\p{C}/u.test(epoch)) {
    return null;
  }

  const key = Buffer.from(encodedKey, 'base64url');
  if (key.length < 32 || key.toString('base64url') !== encodedKey) return null;

  return (id, revision, body) => {
    if (!Number.isSafeInteger(id) || id < 1 || !Number.isSafeInteger(revision) || revision < 1) {
      throw new AppError();
    }
    const context = JSON.stringify(['event-supply:admin-vendor-review', epoch, 1, id, revision]);
    const digest = createHmac('sha256', key).update(context).update('\n').update(body).digest('base64url');
    return `"${digest}"`;
  };
}

export function requireVendorReviewMatch(values, current) {
  if (values === undefined) {
    throw new AppError({ status: 428, publicCode: 'PRECONDITION_REQUIRED', publicMessage: 'If-Match is required' });
  }
  const supplied = values[0]?.replace(/^[\t ]+|[\t ]+$/g, '');
  if (values.length !== 1 || !supplied || !ENTITY_TAG.test(supplied)) {
    requireManagementValidation({ errors: [{ field: 'If-Match', message: 'Provide exactly one entity tag' }] }, 'headers');
  }
  const candidate = Buffer.from(supplied, 'latin1');
  const expected = Buffer.from(current, 'ascii');
  if (supplied.startsWith('W/') || candidate.length !== expected.length || !timingSafeEqual(candidate, expected)) {
    throw new AppError({ status: 412, publicCode: 'PRECONDITION_FAILED', publicMessage: 'Vendor review has changed' });
  }
}
