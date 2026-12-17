import { createHash, randomBytes } from 'node:crypto';

const TOKEN_BYTES = 32;
const TOKEN_LENGTH = 43;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;

function isCanonicalToken(token) {
  return (
    typeof token === 'string' &&
    token.length === TOKEN_LENGTH &&
    TOKEN_PATTERN.test(token)
  );
}

export function generateToken() {
  return randomBytes(TOKEN_BYTES).toString('base64url');
}

export function hashToken(token) {
  if (!isCanonicalToken(token)) {
    throw new TypeError('Invalid token format');
  }

  return createHash('sha256')
    .update(token, 'utf8')
    .digest('hex');
}

export function parseBearerToken(authorizationHeader) {
  if (typeof authorizationHeader !== 'string') {
    return null;
  }

  const match = /^Bearer +([A-Za-z0-9_-]{43})$/i.exec(
    authorizationHeader
  );

  if (
    match?.[0] !== authorizationHeader ||
    !isCanonicalToken(match[1])
  ) {
    return null;
  }

  return match[1];
}