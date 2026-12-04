import { DomainError } from '../domain/errors.js';
import { systemClock } from '../lib/clock.js';
import { signTicketToken, verifyTicketToken } from '../lib/ticketToken.js';

function requireText(value, label) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new DomainError(`${label} must be a non-empty string.`, 'VALIDATION');
  }
  return value.trim();
}

export function createCheckinService(repository, {
  secret = process.env.TICKET_TOKEN_SECRET,
  clock = systemClock,
} = {}) {
  return {
    createTicketToken(reference) {
      return signTicketToken(reference, { secret, now: clock.now() });
    },

    async checkIn({ code, eventId }) {
      const ticketCode = requireText(code, 'Ticket code');
      const checkedEventId = requireText(eventId, 'Event id');
      const now = clock.now();
      const ticket = verifyTicketToken(ticketCode, { secret, now });
      const checkedInAt = new Date(now).toISOString();
      const admitted = await repository.checkInBooking(
        ticket.bookingReference,
        checkedEventId,
        checkedInAt,
      );
      if (admitted) {
        return {
          status: 'checked_in',
          reference: ticket.bookingReference,
          eventId: checkedEventId,
          checkedInAt,
        };
      }

      const booking = await repository.getBookingByReference(ticket.bookingReference);
      if (!booking) {
        throw new DomainError('The ticket code does not match a booking.', 'INVALID');
      }
      if (booking.eventId !== checkedEventId) {
        throw new DomainError('This ticket is for a different event.', 'WRONG_EVENT');
      }
      if (booking.status === 'checked_in') {
        return {
          status: 'duplicate',
          reference: booking.reference,
          eventId: booking.eventId,
          firstUsedAt: booking.checkedInAt,
        };
      }
      if (booking.status === 'cancelled' || booking.status === 'refunded') {
        throw new DomainError('Cancelled or refunded tickets cannot be checked in.', 'BOOKING_NOT_ACTIVE');
      }
      throw new DomainError('Only paid tickets can be checked in.', 'BOOKING_NOT_ACTIVE');
    },
  };
}
