import { createHmac, timingSafeEqual } from 'node:crypto';
import { DomainError } from '../domain/errors.js';

const TOKEN_LIFETIME_SECONDS = 60 * 60;

export function assertTokenSecret(secret) {
  if (typeof secret !== 'string' || secret.length < 32) {
    throw new TypeError('JWT_SECRET must be set to a string of at least 32 characters.');
  }
  return secret;
}

function encodeJson(value) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function signature(input, secret) {
  return createHmac('sha256', secret).update(input).digest();
}

function invalidToken() {
  throw new DomainError('The bearer token is invalid or expired.', 'UNAUTHENTICATED');
}

export function signToken(claims, {
  secret = process.env.JWT_SECRET,
  expiresInSeconds = TOKEN_LIFETIME_SECONDS,
  now = Date.now(),
} = {}) {
  const key = assertTokenSecret(secret);
  if (claims === null || typeof claims !== 'object' || Array.isArray(claims)
    || !Number.isSafeInteger(expiresInSeconds) || expiresInSeconds <= 0
    || !Number.isFinite(now)) {
    throw new TypeError('Token claims, expiry, or clock value is invalid.');
  }
  const issuedAt = Math.floor(now / 1000);
  const header = encodeJson({ alg: 'HS256', typ: 'JWT' });
  const payload = encodeJson({ ...claims, iat: issuedAt, exp: issuedAt + expiresInSeconds });
  const input = `${header}.${payload}`;
  return `${input}.${signature(input, key).toString('base64url')}`;
}

export function verifyToken(token, { secret = process.env.JWT_SECRET, now = Date.now() } = {}) {
  const key = assertTokenSecret(secret);
  if (typeof token !== 'string' || !Number.isFinite(now)) {
    invalidToken();
  }

  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((part) => !/^[A-Za-z0-9_-]+$/.test(part))) {
    invalidToken();
  }

  let header;
  let claims;
  let suppliedSignature;
  try {
    header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    suppliedSignature = Buffer.from(parts[2], 'base64url');
  } catch {
    invalidToken();
  }

  if (header === null || typeof header !== 'object' || header.alg !== 'HS256'
    || claims === null || typeof claims !== 'object' || Array.isArray(claims)
    || typeof claims.sub !== 'string' || claims.sub.length === 0
    || typeof claims.role !== 'string'
    || !Number.isSafeInteger(claims.exp)
    || claims.exp <= Math.floor(now / 1000)) {
    invalidToken();
  }

  const input = `${parts[0]}.${parts[1]}`;
  const expectedSignature = signature(input, key);
  if (suppliedSignature.length !== expectedSignature.length
    || !timingSafeEqual(suppliedSignature, expectedSignature)) {
    invalidToken();
  }
  return claims;
}
