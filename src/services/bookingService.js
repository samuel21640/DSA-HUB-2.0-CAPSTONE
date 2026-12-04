import { assertTransition } from '../domain/bookingStateMachine.js';
import { DomainError } from '../domain/errors.js';
import { calculateRefund } from '../domain/refundPolicy.js';
import { newId, newReference } from '../domain/ids.js';
import { systemClock } from '../lib/clock.js';
import { DEFAULT_BOOKING_HOLD_MS } from '../config.js';
import { createSeatService } from './seatService.js';

const MAX_TICKETS_PER_BOOKING = 10;

function requireNonEmptyString(value, label) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new DomainError(`${label} must be a non-empty string.`, 'VALIDATION');
  }
  return value.trim();
}

function requirePositiveInteger(value, label) {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new DomainError(`${label} must be a positive whole number.`, 'VALIDATION');
  }
  return value;
}

async function findOwnedBooking(repository, reference, userId) {
  const code = requireNonEmptyString(reference, 'Booking reference');
  const booking = await repository.getBookingByReference(code);
  if (!booking) {
    throw new DomainError(`Booking reference "${code}" was not found.`, 'NOT_FOUND');
  }
  if (booking.userId !== userId) {
    throw new DomainError('Booking was not found.', 'NOT_FOUND');
  }
  return booking;
}

export function createBookingService(repository, paymentGateway, {
  clock = systemClock,
  seatService = createSeatService(repository),
  waitlistService = { async offerAvailableSeats() {} },
  bookingHoldMs = DEFAULT_BOOKING_HOLD_MS,
} = {}) {
  if (!Number.isSafeInteger(bookingHoldMs) || bookingHoldMs <= 0) {
    throw new TypeError('Booking hold duration must be a positive integer.');
  }

  return {
    async listBookings(userId) {
      const attendeeId = requireNonEmptyString(userId, 'User id');
      const bookings = await repository.listBookingsByUser(attendeeId);
      return Promise.all(bookings.map(async (booking) => {
        const event = await repository.getEvent(booking.eventId);
        const tier = await repository.getTier(booking.tierId);
        return {
          ...booking,
          eventTitle: event?.title,
          tierName: tier?.name,
        };
      }));
    },

    async getBooking(userId, reference) {
      const attendeeId = requireNonEmptyString(userId, 'User id');
      return findOwnedBooking(repository, reference, attendeeId);
    },

    async createBooking(userId, input) {
      const attendeeId = requireNonEmptyString(userId, 'User id');
      if (input === null || typeof input !== 'object' || Array.isArray(input)) {
        throw new DomainError('Booking must be an object.', 'VALIDATION');
      }
      const eventId = requireNonEmptyString(input.eventId, 'Event id');
      const tierId = requireNonEmptyString(input.tierId, 'Tier id');
      const attendeeName = requireNonEmptyString(input.attendeeName, 'Attendee name');
      const quantity = requirePositiveInteger(input.quantity, 'Ticket quantity');
      if (quantity > MAX_TICKETS_PER_BOOKING) {
        throw new DomainError(
          `A booking cannot contain more than ${MAX_TICKETS_PER_BOOKING} tickets.`,
          'VALIDATION',
        );
      }

      const event = await repository.getEvent(eventId);
      if (!event) {
        throw new DomainError(`Event "${eventId}" was not found.`, 'NOT_FOUND');
      }
      if (!event.published) {
        throw new DomainError('Tickets cannot be booked before the event is published.', 'INVALID_STATE');
      }
      const tier = await repository.getTier(tierId);
      if (!tier || tier.eventId !== event.id) {
        throw new DomainError(`Tier "${tierId}" was not found.`, 'NOT_FOUND');
      }

      const totalCents = tier.priceCents * quantity;
      if (!Number.isSafeInteger(totalCents)) {
        throw new DomainError('Booking total exceeds the supported whole-cent amount.', 'VALIDATION');
      }

      let reference = newReference();
      while (await repository.getBookingByReference(reference)) {
        reference = newReference();
      }
      const createdAtMilliseconds = clock.now();
      const booking = {
        id: newId(),
        reference,
        eventId: event.id,
        tierId: tier.id,
        userId: attendeeId,
        attendeeName,
        quantity,
        totalCents,
        refundCents: 0,
        status: 'pending',
        createdAt: new Date(createdAtMilliseconds).toISOString(),
        holdExpiresAt: new Date(createdAtMilliseconds + bookingHoldMs).toISOString(),
      };

      await repository.reserveTierSeats(tier.id, quantity);
      await repository.saveBooking(booking);
      return booking;
    },

    async payBooking(userId, reference, input = {}) {
      const attendeeId = requireNonEmptyString(userId, 'User id');
      const booking = await findOwnedBooking(repository, reference, attendeeId);
      if (booking.status === 'cancelled' && booking.expiredAt) {
        throw new DomainError('The booking hold has expired.', 'BOOKING_EXPIRED');
      }
      assertTransition(booking.status, 'paid');

      if (input === null || typeof input !== 'object' || Array.isArray(input)) {
        throw new DomainError('Payment options must be an object.', 'VALIDATION');
      }
      if (input.decline !== undefined && typeof input.decline !== 'boolean') {
        throw new DomainError('decline must be a boolean.', 'VALIDATION');
      }

      const result = await paymentGateway.charge({ decline: input.decline === true });
      if (result.status === 'declined') {
        throw new DomainError('The mock payment was declined.', 'PAYMENT_DECLINED');
      }
      if (result.status !== 'success') {
        throw new DomainError('The payment gateway returned an invalid response.', 'PAYMENT_ERROR');
      }

      const changed = await repository.compareAndSetBookingStatus(
        booking.reference,
        'pending',
        'paid',
      );
      if (!changed) {
        if (typeof paymentGateway.refund !== 'function') {
          throw new DomainError('The payment could not be reversed after the booking changed.', 'PAYMENT_ERROR');
        }
        const refund = await paymentGateway.refund({
          amountCents: booking.totalCents,
          bookingReference: booking.reference,
        });
        if (refund?.status !== 'success') {
          throw new DomainError('The payment could not be reversed after the booking changed.', 'PAYMENT_ERROR');
        }
        const latestBooking = await repository.getBookingByReference(booking.reference);
        if (latestBooking?.status === 'cancelled' && latestBooking.expiredAt) {
          throw new DomainError('The booking hold has expired.', 'BOOKING_EXPIRED');
        }
        throw new DomainError('Booking state changed before payment completed.', 'INVALID_TRANSITION');
      }
      return { ...booking, status: 'paid' };
    },

    async cancelBooking(userId, reference) {
      const attendeeId = requireNonEmptyString(userId, 'User id');
      const booking = await findOwnedBooking(repository, reference, attendeeId);
      let nextStatus;
      let refundCents = 0;
      if (booking.status === 'pending') {
        nextStatus = 'cancelled';
      } else if (booking.status === 'paid') {
        const event = await repository.getEvent(booking.eventId);
        if (!event) {
          throw new DomainError(`Event "${booking.eventId}" was not found.`, 'NOT_FOUND');
        }
        refundCents = calculateRefund({
          amountCents: booking.totalCents,
          startsAt: event.date,
          now: clock.now(),
        });
        nextStatus = 'refunded';
      } else {
        assertTransition(booking.status, 'cancelled');
      }
      assertTransition(booking.status, nextStatus);

      const tier = await repository.getTier(booking.tierId);
      if (!tier) {
        throw new DomainError(`Tier "${booking.tierId}" was not found.`, 'NOT_FOUND');
      }
      const changed = await repository.compareAndSetBookingStatus(
        booking.reference,
        booking.status,
        nextStatus,
        { refundCents },
      );
      if (!changed) {
        throw new DomainError('Booking state changed before cancellation completed.', 'INVALID_TRANSITION');
      }
      if (booking.status === 'paid') {
        const result = await paymentGateway.refund({
          amountCents: refundCents,
          bookingReference: booking.reference,
        });
        if (result?.status !== 'success') {
          throw new DomainError('The refund gateway returned an invalid response.', 'PAYMENT_ERROR');
        }
      }
      await seatService.releaseSeats(tier.id, booking.quantity);
      await waitlistService.offerAvailableSeats(tier.id);
      return { ...booking, status: nextStatus, refundCents };
    },

    async cancellationQuote(userId, reference) {
      const attendeeId = requireNonEmptyString(userId, 'User id');
      const booking = await findOwnedBooking(repository, reference, attendeeId);
      if (booking.status === 'pending') {
        return { reference: booking.reference, refundCents: 0 };
      }
      if (booking.status !== 'paid') {
        assertTransition(booking.status, 'cancelled');
      }
      const event = await repository.getEvent(booking.eventId);
      if (!event) {
        throw new DomainError(`Event "${booking.eventId}" was not found.`, 'NOT_FOUND');
      }
      return {
        reference: booking.reference,
        refundCents: calculateRefund({
          amountCents: booking.totalCents,
          startsAt: event.date,
          now: clock.now(),
        }),
      };
    },
  };
}
