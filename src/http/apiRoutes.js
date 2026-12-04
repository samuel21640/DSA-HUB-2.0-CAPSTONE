import { requireRole } from './guards.js';
import { createRateLimiter, rateLimitResponse } from '../lib/rateLimit.js';

export function registerApiRoutes(router, {
  eventService,
  bookingService,
  waitlistService,
  checkinService,
  tokenSecret = process.env.JWT_SECRET,
  checkinRateLimiter = createRateLimiter({ limit: 30, windowMs: 60 * 1000 }),
}) {
  router.post('/api/events', async ({ body, request }) => {
    const user = requireRole(request, 'organizer', { secret: tokenSecret });
    return {
      statusCode: 201,
      body: await eventService.createEvent(user.sub, body),
    };
  });
  router.post('/api/events/:id/tiers', async ({ body, params, request }) => {
    const user = requireRole(request, 'organizer', { secret: tokenSecret });
    return {
      statusCode: 201,
      body: await eventService.addTier(user.sub, params.id, body),
    };
  });
  router.post('/api/events/:id/publish', async ({ params, request }) => {
    const user = requireRole(request, 'organizer', { secret: tokenSecret });
    return { body: await eventService.publishEvent(user.sub, params.id) };
  });
  router.get('/api/events/mine', async ({ request }) => {
    const user = requireRole(request, 'organizer', { secret: tokenSecret });
    return { body: await eventService.listOrganizerEvents(user.sub) };
  });
  router.get('/api/events/:id', async ({ params }) => ({
    body: await eventService.getEvent(params.id),
  }));
  router.get('/api/events', async ({ url }) => ({
    body: await eventService.searchEvents(Object.fromEntries(url.searchParams)),
  }));
  router.post('/api/waitlist', async ({ body, request }) => {
    const user = requireRole(request, 'attendee', { secret: tokenSecret });
    return {
      statusCode: 201,
      body: await waitlistService.join(user.sub, body),
    };
  });
  router.get('/api/waitlist', async ({ request }) => {
    const user = requireRole(request, 'attendee', { secret: tokenSecret });
    return { body: await waitlistService.listForUser(user.sub) };
  });
  router.post('/api/waitlist/:offerId/accept', async ({ params, request }) => {
    const user = requireRole(request, 'attendee', { secret: tokenSecret });
    return {
      body: await waitlistService.accept(user.sub, params.offerId),
    };
  });
  router.post('/api/bookings', async ({ body, request }) => {
    const user = requireRole(request, 'attendee', { secret: tokenSecret });
    return {
      statusCode: 201,
      body: await bookingService.createBooking(user.sub, body),
    };
  });
  router.get('/api/bookings', async ({ request }) => {
    const user = requireRole(request, 'attendee', { secret: tokenSecret });
    const bookings = await bookingService.listBookings(user.sub);
    return {
      body: bookings.map((booking) => (booking.status === 'paid'
        ? { ...booking, ticketToken: checkinService.createTicketToken(booking.reference) }
        : booking)),
    };
  });
  router.get('/api/bookings/:reference', async ({ params, request }) => {
    const user = requireRole(request, 'attendee', { secret: tokenSecret });
    const booking = await bookingService.getBooking(user.sub, params.reference);
    return {
      body: booking.status === 'paid'
        ? { ...booking, ticketToken: checkinService.createTicketToken(booking.reference) }
        : booking,
    };
  });
  router.get('/api/bookings/:reference/cancellation-quote', async ({ params, request }) => {
    const user = requireRole(request, 'attendee', { secret: tokenSecret });
    return {
      body: await bookingService.cancellationQuote(user.sub, params.reference),
    };
  });
  router.post('/api/bookings/:reference/pay', async ({ body, params, request }) => {
    const user = requireRole(request, 'attendee', { secret: tokenSecret });
    return {
      body: await bookingService.payBooking(user.sub, params.reference, body ?? {}),
    };
  });
  router.post('/api/bookings/:reference/cancel', async ({ params, request }) => {
    const user = requireRole(request, 'attendee', { secret: tokenSecret });
    return {
      body: await bookingService.cancelBooking(user.sub, params.reference),
    };
  });
  router.post('/api/checkin', async ({ body, request }) => {
    const limited = rateLimitResponse(request, checkinRateLimiter);
    if (limited) {
      return limited;
    }
    requireRole(request, 'staff', { secret: tokenSecret });
    const result = await checkinService.checkIn(body ?? {});
    if (result.status === 'duplicate') {
      return {
        statusCode: 409,
        body: {
          error: {
            code: 'DUPLICATE_CHECKIN',
            message: `This ticket was already used at ${result.firstUsedAt}.`,
            firstUsedAt: result.firstUsedAt,
          },
        },
      };
    }
    return { body: result };
  });
  return router;
}
