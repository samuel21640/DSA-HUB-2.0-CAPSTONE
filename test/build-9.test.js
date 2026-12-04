import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../src/db/connection.js';
import { DomainError } from '../src/domain/errors.js';
import { createRateLimiter } from '../src/lib/rateLimit.js';
import {
  assertTicketTokenSecret,
  signTicketToken,
  verifyTicketToken,
} from '../src/lib/ticketToken.js';
import { signToken } from '../src/lib/token.js';
import { createMemoryRepository } from '../src/repositories/memory.js';
import { createSqliteRepository } from '../src/repositories/sqlite.js';
import { createServerApp, startServer } from '../src/server.js';

const JWT_SECRET = 'build-nine-login-secret-with-at-least-32-characters';
const TICKET_SECRET = 'build-nine-ticket-secret-with-at-least-32-characters';

function authToken(sub, role) {
  return signToken({ sub, role }, { secret: JWT_SECRET });
}

async function startTestServer(t, {
  repository = createMemoryRepository(),
  loginRateLimiter,
  checkinRateLimiter,
} = {}) {
  const app = createServerApp({
    repository,
    tokenSecret: JWT_SECRET,
    ticketTokenSecret: TICKET_SECRET,
    loginRateLimiter,
    checkinRateLimiter,
  });
  const server = startServer({ port: 0, app });
  await once(server, 'listening');
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  }));
  return {
    repository,
    baseUrl: `http://127.0.0.1:${server.address().port}`,
  };
}

async function postJson(baseUrl, route, payload, token) {
  return fetch(`${baseUrl}${route}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(payload),
  });
}

async function createPaidBooking(baseUrl) {
  const organizerToken = authToken('organizer-1', 'organizer');
  const attendeeToken = authToken('attendee-1', 'attendee');
  const eventResponse = await postJson(baseUrl, '/api/events', {
    title: 'Build Nine Event',
    city: 'Lagos',
    venue: 'Main Hall',
    date: '2099-12-05T17:00:00.000Z',
  }, organizerToken);
  assert.equal(eventResponse.status, 201);
  const event = await eventResponse.json();
  const tierResponse = await postJson(baseUrl, `/api/events/${event.id}/tiers`, {
    name: 'General',
    priceCents: 500,
    capacity: 2,
  }, organizerToken);
  const tier = await tierResponse.json();
  await postJson(baseUrl, `/api/events/${event.id}/publish`, {}, organizerToken);
  const bookingResponse = await postJson(baseUrl, '/api/bookings', {
    eventId: event.id,
    tierId: tier.id,
    attendeeName: 'Ticket Holder PII',
    quantity: 1,
  }, attendeeToken);
  assert.equal(bookingResponse.status, 201);
  const booking = await bookingResponse.json();
  const paidResponse = await postJson(
    baseUrl,
    `/api/bookings/${booking.reference}/pay`,
    {},
    attendeeToken,
  );
  assert.equal(paidResponse.status, 200);
  const detailResponse = await fetch(`${baseUrl}/api/bookings/${booking.reference}`, {
    headers: { authorization: `Bearer ${attendeeToken}` },
  });
  return {
    event,
    tier,
    booking: await detailResponse.json(),
    attendeeToken,
    staffToken: authToken('staff-1', 'staff'),
  };
}

async function checkIn(baseUrl, eventId, code, token = authToken('staff-1', 'staff')) {
  return postJson(baseUrl, '/api/checkin', { eventId, code }, token);
}

test('ticket codes contain only a booking reference and issued-at time and reject edits', () => {
  const token = signTicketToken('ABCD2345', {
    secret: TICKET_SECRET,
    now: Date.parse('2027-01-01T00:00:00.000Z'),
  });
  const [payloadPart] = token.split('.');
  assert.deepEqual(JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8')), {
    bookingReference: 'ABCD2345',
    issuedAt: 1798761600,
  });
  assert.deepEqual(verifyTicketToken(token, {
    secret: TICKET_SECRET,
    now: Date.parse('2027-01-01T00:00:01.000Z'),
  }), {
    bookingReference: 'ABCD2345',
    issuedAt: 1798761600,
  });
  const signature = token.split('.')[1];
  const changedSignature = `${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`;
  assert.throws(
    () => verifyTicketToken(`${payloadPart}.${changedSignature}`, { secret: TICKET_SECRET }),
    (error) => error instanceof DomainError && error.code === 'INVALID',
  );
  assert.throws(() => assertTicketTokenSecret(''), /TICKET_TOKEN_SECRET must be set/);
  assert.throws(() => createServerApp({
    repository: createMemoryRepository(),
    tokenSecret: JWT_SECRET,
    ticketTokenSecret: JWT_SECRET,
  }), /must be different from JWT_SECRET/);
});

test('ticket check-in admits a paid ticket once and reports when a duplicate was first used', async (t) => {
  const { baseUrl } = await startTestServer(t);
  const { event, booking } = await createPaidBooking(baseUrl);
  const payload = JSON.parse(Buffer.from(
    booking.ticketToken.split('.')[0],
    'base64url',
  ).toString('utf8'));
  assert.deepEqual(Object.keys(payload).sort(), ['bookingReference', 'issuedAt']);
  assert.equal(JSON.stringify(payload).includes('Ticket Holder PII'), false);

  const admitted = await checkIn(baseUrl, event.id, booking.ticketToken);
  assert.equal(admitted.status, 200);
  const firstResult = await admitted.json();
  assert.equal(firstResult.status, 'checked_in');
  assert.equal(firstResult.reference, booking.reference);

  const duplicate = await checkIn(baseUrl, event.id, booking.ticketToken);
  assert.equal(duplicate.status, 409);
  const duplicateBody = await duplicate.json();
  assert.equal(duplicateBody.error.code, 'DUPLICATE_CHECKIN');
  assert.equal(duplicateBody.error.firstUsedAt, firstResult.checkedInAt);
  assert.ok(duplicateBody.error.message.includes(firstResult.checkedInAt));
});

test('forged codes, wrong roles, cancelled tickets, and wrong-event scans are rejected', async (t) => {
  const { baseUrl } = await startTestServer(t);
  const { event, tier, booking } = await createPaidBooking(baseUrl);
  const [payload, signature] = booking.ticketToken.split('.');
  const alteredSignature = `${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`;

  const forged = await checkIn(baseUrl, event.id, `${payload}.${alteredSignature}`);
  assert.equal(forged.status, 400);
  assert.equal((await forged.json()).error.code, 'INVALID');

  const wrongRole = await checkIn(
    baseUrl,
    event.id,
    booking.ticketToken,
    authToken('attendee-1', 'attendee'),
  );
  assert.equal(wrongRole.status, 403);
  assert.equal((await wrongRole.json()).error.code, 'FORBIDDEN');

  const wrongEvent = await checkIn(baseUrl, 'another-event', booking.ticketToken);
  assert.equal(wrongEvent.status, 409);
  assert.equal((await wrongEvent.json()).error.code, 'WRONG_EVENT');

  const refundResponse = await postJson(
    baseUrl,
    `/api/bookings/${booking.reference}/cancel`,
    {},
    authToken('attendee-1', 'attendee'),
  );
  assert.equal(refundResponse.status, 200);
  assert.equal((await refundResponse.json()).status, 'refunded');
  const refunded = await checkIn(baseUrl, event.id, booking.ticketToken);
  assert.equal(refunded.status, 409);
  assert.equal((await refunded.json()).error.code, 'BOOKING_NOT_ACTIVE');

  const pendingResponse = await postJson(baseUrl, '/api/bookings', {
    eventId: event.id,
    tierId: tier.id,
    attendeeName: 'Cancelled Holder',
    quantity: 1,
  }, authToken('attendee-2', 'attendee'));
  assert.equal(pendingResponse.status, 201);
  const pending = await pendingResponse.json();
  const cancelResponse = await postJson(
    baseUrl,
    `/api/bookings/${pending.reference}/cancel`,
    {},
    authToken('attendee-2', 'attendee'),
  );
  assert.equal(cancelResponse.status, 200);
  const cancelledCode = signTicketToken(pending.reference, { secret: TICKET_SECRET });
  const cancelled = await checkIn(baseUrl, event.id, cancelledCode);
  assert.equal(cancelled.status, 409);
  assert.equal((await cancelled.json()).error.code, 'BOOKING_NOT_ACTIVE');
});

test('two simultaneous SQLite scans admit exactly one request', async (t) => {
  const database = openDatabase({ filename: ':memory:' });
  const repository = createSqliteRepository(database);
  t.after(() => repository.close());
  const { baseUrl } = await startTestServer(t, { repository });
  const { event, booking } = await createPaidBooking(baseUrl);

  const responses = await Promise.all([
    checkIn(baseUrl, event.id, booking.ticketToken),
    checkIn(baseUrl, event.id, booking.ticketToken),
  ]);
  assert.deepEqual(responses.map((response) => response.status).sort(), [200, 409]);
  const bodies = await Promise.all(responses.map((response) => response.json()));
  assert.equal(bodies.filter((body) => body.status === 'checked_in').length, 1);
  const duplicate = bodies.find((body) => body.error?.code === 'DUPLICATE_CHECKIN');
  const admitted = bodies.find((body) => body.status === 'checked_in');
  assert.equal(duplicate.error.firstUsedAt, admitted.checkedInAt);
  const stored = await repository.getBookingByReference(booking.reference);
  assert.equal(stored.status, 'checked_in');
  assert.equal(stored.checkedInAt, admitted.checkedInAt);
});

test('security headers are on API and static responses and rate limits are per IP', async (t) => {
  const loginRateLimiter = createRateLimiter({ limit: 1, windowMs: 60_000 });
  const checkinRateLimiter = createRateLimiter({ limit: 1, windowMs: 60_000 });
  const { baseUrl } = await startTestServer(t, { loginRateLimiter, checkinRateLimiter });

  const page = await fetch(`${baseUrl}/checkin.html`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /script-src 'self'/);
  assert.doesNotMatch(page.headers.get('content-security-policy'), /unsafe-inline/);
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(page.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');

  const firstLogin = await postJson(baseUrl, '/api/auth/login', {
    email: 'missing@example.test',
    password: 'a-safe-password',
  });
  assert.equal(firstLogin.status, 401);
  assert.match(firstLogin.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal(firstLogin.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(firstLogin.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  const limitedLogin = await postJson(baseUrl, '/api/auth/login', {
    email: 'missing@example.test',
    password: 'a-safe-password',
  });
  assert.equal(limitedLogin.status, 429);
  assert.equal(limitedLogin.headers.get('retry-after'), '60');
  const firstCheckinAttempt = await postJson(baseUrl, '/api/checkin', {
    eventId: 'event-1',
    code: 'invalid',
  });
  assert.equal(firstCheckinAttempt.status, 401);
  const limitedCheckin = await postJson(baseUrl, '/api/checkin', {
    eventId: 'event-1',
    code: 'invalid',
  });
  assert.equal(limitedCheckin.status, 429);

  const independent = createRateLimiter({
    limit: 1,
    windowMs: 1000,
    now: () => 100,
  });
  assert.equal(independent.consume('192.0.2.1').allowed, true);
  assert.equal(independent.consume('192.0.2.1').allowed, false);
  assert.equal(independent.consume('192.0.2.2').allowed, true);
});

test('SQLite adds the check-in timestamp column when upgrading an existing database', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'event-ticketing-checkin-migration-'));
  const filename = path.join(directory, 'ticketing.sqlite');
  const legacyDatabase = new DatabaseSync(filename);
  legacyDatabase.exec(`
    CREATE TABLE bookings (
      id TEXT PRIMARY KEY,
      reference TEXT NOT NULL UNIQUE,
      event_id TEXT NOT NULL,
      tier_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      attendee_name TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      total_cents INTEGER NOT NULL,
      refund_cents INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT '',
      hold_expires_at TEXT,
      expired_at TEXT,
      status TEXT NOT NULL
    )
  `);
  legacyDatabase.close();
  const migratedDatabase = openDatabase({ filename });
  t.after(async () => {
    migratedDatabase.close();
    await rm(directory, { recursive: true, force: true });
  });
  const columns = migratedDatabase.prepare('PRAGMA table_info(bookings)').all()
    .map((column) => column.name);
  assert.ok(columns.includes('checked_in_at'));
});
