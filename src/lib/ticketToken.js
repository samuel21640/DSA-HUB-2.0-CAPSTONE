import { createHmac, timingSafeEqual } from 'node:crypto';
import { DomainError } from '../domain/errors.js';

export function assertTicketTokenSecret(secret = process.env.TICKET_TOKEN_SECRET) {
  if (typeof secret !== 'string' || secret.length < 32) {
    throw new TypeError('TICKET_TOKEN_SECRET must be set to a string of at least 32 characters.');
  }
  return secret;
}

function invalidTicket() {
  throw new DomainError('The ticket code is invalid.', 'INVALID');
}

function encodePayload(payload) {
  return Buffer.from(JSON.stringify(payload)).toString('base64url');
}

function signPayload(encodedPayload, secret) {
  return createHmac('sha256', secret).update(encodedPayload).digest();
}

export function signTicketToken(bookingReference, {
  secret = process.env.TICKET_TOKEN_SECRET,
  now = Date.now(),
} = {}) {
  const key = assertTicketTokenSecret(secret);
  if (typeof bookingReference !== 'string' || bookingReference.trim().length === 0
    || !Number.isFinite(now) || now < 0) {
    throw new TypeError('Ticket reference or issued-at time is invalid.');
  }
  const payload = encodePayload({
    bookingReference,
    issuedAt: Math.floor(now / 1000),
  });
  return `${payload}.${signPayload(payload, key).toString('base64url')}`;
}

export function verifyTicketToken(token, {
  secret = process.env.TICKET_TOKEN_SECRET,
  now = Date.now(),
} = {}) {
  const key = assertTicketTokenSecret(secret);
  if (typeof token !== 'string' || token.length > 2048
    || !Number.isFinite(now) || now < 0) {
    invalidTicket();
  }

  const parts = token.split('.');
  if (parts.length !== 2 || parts.some((part) => !/^[A-Za-z0-9_-]+$/.test(part))) {
    invalidTicket();
  }

  let payload;
  let suppliedSignature;
  try {
    payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    suppliedSignature = Buffer.from(parts[1], 'base64url');
  } catch {
    invalidTicket();
  }
  if (Buffer.from(JSON.stringify(payload)).toString('base64url') !== parts[0]
    || suppliedSignature.toString('base64url') !== parts[1]) {
    invalidTicket();
  }

  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)
    || Object.keys(payload).length !== 2
    || typeof payload.bookingReference !== 'string'
    || payload.bookingReference.trim().length === 0
    || !Number.isSafeInteger(payload.issuedAt)
    || payload.issuedAt < 0
    || payload.issuedAt > Math.floor(now / 1000)) {
    invalidTicket();
  }

  const expectedSignature = signPayload(parts[0], key);
  if (suppliedSignature.length !== expectedSignature.length
    || !timingSafeEqual(suppliedSignature, expectedSignature)) {
    invalidTicket();
  }

  return {
    bookingReference: payload.bookingReference,
    issuedAt: payload.issuedAt,
  };
}
