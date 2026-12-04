import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { openDatabase } from '../src/db/connection.js';
import { calculateRefund } from '../src/domain/refundPolicy.js';
import { DomainError } from '../src/domain/errors.js';
import { createClock } from '../src/lib/clock.js';
import { createMockPaymentGateway } from '../src/lib/mockPaymentGateway.js';
import { signToken } from '../src/lib/token.js';
import { createMemoryRepository } from '../src/repositories/memory.js';
import { createSqliteRepository } from '../src/repositories/sqlite.js';
import { createBookingService } from '../src/services/bookingService.js';
import { createEventService } from '../src/services/eventService.js';
import { createSeatService } from '../src/services/seatService.js';
import { createWaitlistService } from '../src/services/waitlistService.js';
import { runMaintenance } from '../src/jobs/maintenance.js';
import { createServerApp, startServer } from '../src/server.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const TEST_SECRET = 'build-eight-test-secret-with-at-least-32-characters';
const TEST_TICKET_SECRET = 'build-eight-ticket-secret-with-at-least-32-chars';

function assertCode(callback, code) {
  assert.throws(callback, (error) => error instanceof DomainError && error.code === code);
}

function makeServices({ now, bookingHoldMs = 1000, offerDurationMs = 1000 } = {}) {
  const repository = createMemoryRepository();
  const clock = createClock({ now: () => now.value });
  const seatService = createSeatService(repository);
  const waitlistService = createWaitlistService(repository, {
    clock,
    bookingHoldMs,
    offerDurationMs,
  });
  const baseGateway = createMockPaymentGateway();
  const refunds = [];
  const paymentGateway = {
    charge: (input) => baseGateway.charge(input),
    async refund(input) {
      refunds.push(input);
      return baseGateway.refund(input);
    },
  };
  const bookingService = createBookingService(repository, paymentGateway, {
    clock,
    bookingHoldMs,
    seatService,
    waitlistService,
  });
  const eventService = createEventService(repository);
  return {
    repository,
    clock,
    seatService,
    waitlistService,
    bookingService,
    eventService,
    refunds,
  };
}

async function createPublishedEvent(services, { capacity = 1, startsAt } = {}) {
  const event = await services.eventService.createEvent('organizer-1', {
    title: 'Build Eight Event',
    city: 'Lagos',
    venue: 'Main Hall',
    date: new Date(startsAt).toISOString(),
  });
  const tier = await services.eventService.addTier('organizer-1', event.id, {
    name: 'General',
    priceCents: 101,
    capacity,
  });
  await services.eventService.publishEvent('organizer-1', event.id);
  return { event, tier };
}

test('refund thresholds include exact boundaries and floor partial cents', () => {
  const now = Date.parse('2027-01-01T00:00:00.000Z');
  const refundAt = (timeUntilStart) => calculateRefund({
    amountCents: 101,
    startsAt: now + timeUntilStart,
    now,
  });

  assert.equal(refundAt(7 * DAY_MS), 101);
  assert.equal(refundAt(6 * DAY_MS + 23 * 60 * 60 * 1000), 50);
  assert.equal(refundAt(2 * DAY_MS), 50);
  assert.equal(refundAt(2 * DAY_MS - 60 * 60 * 1000), 0);
  assertCode(() => refundAt(0), 'EVENT_STARTED');
});

test('paid cancellation refunds and releases seats only once using status compare-and-set', async () => {
  const now = { value: Date.parse('2027-01-01T00:00:00.000Z') };
  const services = makeServices({ now });
  const { event, tier } = await createPublishedEvent(services, {
    startsAt: now.value + 10 * DAY_MS,
  });
  const booking = await services.bookingService.createBooking('attendee-1', {
    eventId: event.id,
    tierId: tier.id,
    attendeeName: 'Ada',
    quantity: 1,
  });
  await services.bookingService.payBooking('attendee-1', booking.reference);

  const cancelled = await services.bookingService.cancelBooking('attendee-1', booking.reference);
  assert.equal(cancelled.status, 'refunded');
  assert.equal(cancelled.refundCents, 101);
  assert.equal((await services.repository.getTier(tier.id)).available, 1);
  assert.deepEqual(services.refunds, [{
    amountCents: 101,
    bookingReference: booking.reference,
  }]);

  await assert.rejects(
    services.bookingService.cancelBooking('attendee-1', booking.reference),
    (error) => error.code === 'INVALID_TRANSITION',
  );
  assert.equal((await services.repository.getTier(tier.id)).available, 1);
  assert.equal(services.refunds.length, 1);
});

test('a paid booking cannot be cancelled after its event starts', async () => {
  const now = { value: Date.parse('2027-01-01T00:00:00.000Z') };
  const services = makeServices({ now });
  const { event, tier } = await createPublishedEvent(services, { startsAt: now.value });
  const booking = await services.bookingService.createBooking('attendee-1', {
    eventId: event.id,
    tierId: tier.id,
    attendeeName: 'Ada',
    quantity: 1,
  });
  await services.bookingService.payBooking('attendee-1', booking.reference);

  await assert.rejects(
    services.bookingService.cancelBooking('attendee-1', booking.reference),
    (error) => error.code === 'EVENT_STARTED',
  );
  assert.equal((await services.repository.getBookingByReference(booking.reference)).status, 'paid');
  assert.equal((await services.repository.getTier(tier.id)).available, 0);
  assert.equal(services.refunds.length, 0);
});

test('waitlist routes offer and hold seats in FIFO order, then pass an expired offer', async (t) => {
  const now = { value: Date.parse('2027-01-01T00:00:00.000Z') };
  const repository = createMemoryRepository();
  const clock = createClock({ now: () => now.value });
  const app = createServerApp({
    repository,
    tokenSecret: TEST_SECRET,
    ticketTokenSecret: TEST_TICKET_SECRET,
    clock,
    offerDurationMs: 1000,
    bookingHoldMs: 1000,
  });
  const server = startServer({ port: 0, app });
  await once(server, 'listening');
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  }));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const tokenFor = (id, role = 'attendee') => signToken(
    { sub: id, role },
    { secret: TEST_SECRET },
  );
  const organizerToken = tokenFor('organizer-1', 'organizer');
  const buyerToken = tokenFor('buyer');
  const tokens = ['waiter-a', 'waiter-b', 'waiter-c'].map((id) => tokenFor(id));
  const post = (url, body, token) => fetch(`${baseUrl}${url}`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  const eventResponse = await post('/api/events', {
    title: 'Waitlist Event',
    city: 'Lagos',
    venue: 'Main Hall',
    date: new Date(now.value + 10 * DAY_MS).toISOString(),
  }, organizerToken);
  const event = await eventResponse.json();
  const tierResponse = await post(`/api/events/${event.id}/tiers`, {
    name: 'General',
    priceCents: 101,
    capacity: 1,
  }, organizerToken);
  const tier = await tierResponse.json();
  await post(`/api/events/${event.id}/publish`, {}, organizerToken);

  const notSoldOut = await post('/api/waitlist', {
    eventId: event.id,
    tierId: tier.id,
    attendeeName: 'A',
  }, tokens[0]);
  assert.equal(notSoldOut.status, 409);
  assert.equal((await notSoldOut.json()).error.code, 'NOT_SOLD_OUT');

  const bookingResponse = await post('/api/bookings', {
    eventId: event.id,
    tierId: tier.id,
    attendeeName: 'Buyer',
    quantity: 1,
  }, buyerToken);
  const booking = await bookingResponse.json();
  const quoteResponse = await fetch(
    `${baseUrl}/api/bookings/${booking.reference}/cancellation-quote`,
    { headers: { authorization: `Bearer ${buyerToken}` } },
  );
  assert.equal(quoteResponse.status, 200);
  assert.equal((await quoteResponse.json()).refundCents, 0);

  for (const [index, name] of ['A', 'B', 'C'].entries()) {
    const joined = await post('/api/waitlist', {
      eventId: event.id,
      tierId: tier.id,
      attendeeName: name,
    }, tokens[index]);
    assert.equal(joined.status, 201);
  }
  const duplicate = await post('/api/waitlist', {
    eventId: event.id,
    tierId: tier.id,
    attendeeName: 'A',
  }, tokens[0]);
  assert.equal(duplicate.status, 409);
  assert.equal((await duplicate.json()).error.code, 'ALREADY_ON_WAITLIST');

  const cancelled = await post(`/api/bookings/${booking.reference}/cancel`, {}, buyerToken);
  assert.equal(cancelled.status, 200);
  const listA = await fetch(`${baseUrl}/api/waitlist`, {
    headers: { authorization: `Bearer ${tokens[0]}` },
  });
  const [offerA] = await listA.json();
  assert.equal(offerA.status, 'offered');
  assert.equal((await repository.getTier(tier.id)).available, 0);

  now.value += 1001;
  const listB = await fetch(`${baseUrl}/api/waitlist`, {
    headers: { authorization: `Bearer ${tokens[1]}` },
  });
  const [offerB] = await listB.json();
  assert.equal(offerB.status, 'offered');

  const expiredAccept = await post(
    `/api/waitlist/${offerA.offerId}/accept`,
    {},
    tokens[0],
  );
  assert.equal(expiredAccept.status, 409);
  assert.equal((await expiredAccept.json()).error.code, 'OFFER_EXPIRED');
  const accepted = await post(`/api/waitlist/${offerB.offerId}/accept`, {}, tokens[1]);
  assert.equal(accepted.status, 200);
  assert.equal((await accepted.json()).status, 'pending');
  assert.equal((await repository.getTier(tier.id)).available, 0);
});

test('maintenance expires unpaid holds once and offers their seats to the waitlist', async () => {
  const now = { value: Date.parse('2027-01-01T00:00:00.000Z') };
  const services = makeServices({ now, bookingHoldMs: 1000, offerDurationMs: 1000 });
  const { event, tier } = await createPublishedEvent(services, {
    capacity: 2,
    startsAt: now.value + 10 * DAY_MS,
  });
  const expiredBooking = await services.bookingService.createBooking('attendee-pending', {
    eventId: event.id,
    tierId: tier.id,
    attendeeName: 'Pending',
    quantity: 1,
  });
  const paidBooking = await services.bookingService.createBooking('attendee-paid', {
    eventId: event.id,
    tierId: tier.id,
    attendeeName: 'Paid',
    quantity: 1,
  });
  await services.bookingService.payBooking('attendee-paid', paidBooking.reference);
  const entry = await services.waitlistService.join('waiter-1', {
    eventId: event.id,
    tierId: tier.id,
    attendeeName: 'Waiter',
  });

  now.value += 1001;
  const job = {
    repository: services.repository,
    seatService: services.seatService,
    waitlistService: services.waitlistService,
    clock: services.clock,
  };
  assert.deepEqual(await runMaintenance(job), {
    cancelledBookings: 1,
    expiredOffers: 0,
  });
  const cancelled = await services.repository.getBookingByReference(expiredBooking.reference);
  const stillPaid = await services.repository.getBookingByReference(paidBooking.reference);
  assert.equal(cancelled.status, 'cancelled');
  assert.ok(cancelled.expiredAt);
  assert.equal(stillPaid.status, 'paid');
  assert.equal((await services.repository.getTier(tier.id)).available, 0);
  assert.equal((await services.repository.getWaitlistOffer(
    (await services.repository.listWaitlistForUser('waiter-1'))[0].offerId,
  )).entryId, entry.id);
  await assert.rejects(
    services.bookingService.payBooking('attendee-pending', expiredBooking.reference),
    (error) => error.code === 'BOOKING_EXPIRED',
  );

  assert.deepEqual(await runMaintenance(job), {
    cancelledBookings: 0,
    expiredOffers: 0,
  });
  assert.equal((await services.repository.getTier(tier.id)).available, 0);
});

test('SQLite atomically holds and accepts a waitlist offer', async (t) => {
  const now = { value: Date.parse('2027-01-01T00:00:00.000Z') };
  const clock = createClock({ now: () => now.value });
  const database = openDatabase({ filename: ':memory:' });
  const repository = createSqliteRepository(database);
  t.after(() => repository.close());
  await repository.createUser({
    id: 'waiter',
    name: 'Waiter',
    email: 'waiter@example.test',
    passwordHash: 'test-hash',
    role: 'attendee',
  });
  const seatService = createSeatService(repository);
  const waitlistService = createWaitlistService(repository, {
    clock,
    offerDurationMs: 1000,
    bookingHoldMs: 1000,
  });
  const bookingService = createBookingService(repository, createMockPaymentGateway(), {
    clock,
    seatService,
    waitlistService,
    bookingHoldMs: 1000,
  });
  const eventService = createEventService(repository);
  const event = await eventService.createEvent('organizer', {
    title: 'SQLite Waitlist Event',
    city: 'Lagos',
    venue: 'Main Hall',
    date: new Date(now.value + 10 * DAY_MS).toISOString(),
  });
  const tier = await eventService.addTier('organizer', event.id, {
    name: 'General',
    priceCents: 101,
    capacity: 1,
  });
  await eventService.publishEvent('organizer', event.id);
  const booking = await bookingService.createBooking('buyer', {
    eventId: event.id,
    tierId: tier.id,
    attendeeName: 'Buyer',
    quantity: 1,
  });
  await waitlistService.join('waiter', {
    eventId: event.id,
    tierId: tier.id,
    attendeeName: 'Waiter',
  });
  await bookingService.cancelBooking('buyer', booking.reference);

  const [entry] = await repository.listWaitlistForUser('waiter');
  assert.equal(entry.status, 'offered');
  assert.equal((await repository.getTier(tier.id)).available, 0);
  const accepted = await waitlistService.accept('waiter', entry.offerId);
  assert.equal(accepted.status, 'pending');
  assert.equal((await repository.getBookingByReference(accepted.reference)).userId, 'waiter');
  assert.equal((await repository.listWaitlistForUser('waiter'))[0].status, 'accepted');
});
