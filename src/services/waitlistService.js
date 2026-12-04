import { DomainError } from '../domain/errors.js';
import { newId, newReference } from '../domain/ids.js';
import { systemClock } from '../lib/clock.js';
import { DEFAULT_BOOKING_HOLD_MS, DEFAULT_WAITLIST_OFFER_MS } from '../config.js';

const MAX_TICKETS_PER_BOOKING = 10;

function requireText(value, label) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new DomainError(`${label} must be a non-empty string.`, 'VALIDATION');
  }
  return value.trim();
}

function isoTime(milliseconds) {
  return new Date(milliseconds).toISOString();
}

export function createWaitlistService(repository, {
  clock = systemClock,
  offerDurationMs = DEFAULT_WAITLIST_OFFER_MS,
  bookingHoldMs = DEFAULT_BOOKING_HOLD_MS,
} = {}) {
  if (!Number.isSafeInteger(offerDurationMs) || offerDurationMs <= 0
    || !Number.isSafeInteger(bookingHoldMs) || bookingHoldMs <= 0) {
    throw new TypeError('Waitlist and booking hold durations must be positive integers.');
  }

  async function expireOffer(offer, now) {
    const expired = await repository.expireWaitlistOffer(offer.id, now);
    if (expired) {
      await offerAvailableSeats(offer.tierId);
    }
    return expired;
  }

  async function offerAvailableSeats(tierId) {
    const nowMilliseconds = clock.now();
    const now = isoTime(nowMilliseconds);
    const activeOffer = await repository.getActiveOfferForTier(tierId);
    if (activeOffer) {
      if (activeOffer.expiresAt > now) {
        return activeOffer;
      }
      await repository.expireWaitlistOffer(activeOffer.id, now);
    }

    const tier = await repository.getTier(tierId);
    if (!tier || tier.available === 0) {
      return undefined;
    }
    const [firstEntry] = await repository.listWaitingEntries(tierId);
    if (!firstEntry || firstEntry.quantity > tier.available) {
      return undefined;
    }
    return repository.createWaitlistOffer(
      firstEntry.id,
      now,
      isoTime(nowMilliseconds + offerDurationMs),
    );
  }

  return {
    async join(userId, input) {
      const attendeeId = requireText(userId, 'User id');
      if (input === null || typeof input !== 'object' || Array.isArray(input)) {
        throw new DomainError('Waitlist details must be an object.', 'VALIDATION');
      }
      const eventId = requireText(input.eventId, 'Event id');
      const tierId = requireText(input.tierId, 'Tier id');
      const attendeeName = requireText(input.attendeeName, 'Attendee name');
      const quantity = input.quantity ?? 1;
      if (!Number.isSafeInteger(quantity) || quantity < 1
        || quantity > MAX_TICKETS_PER_BOOKING) {
        throw new DomainError('Waitlist quantity must be a whole number from 1 to 10.', 'VALIDATION');
      }

      const event = await repository.getEvent(eventId);
      if (!event || !event.published) {
        throw new DomainError(`Event "${eventId}" was not found.`, 'NOT_FOUND');
      }
      const tier = await repository.getTier(tierId);
      if (!tier || tier.eventId !== eventId) {
        throw new DomainError(`Tier "${tierId}" was not found.`, 'NOT_FOUND');
      }
      if (tier.available > 0) {
        throw new DomainError('The ticket tier is not sold out.', 'NOT_SOLD_OUT');
      }

      const entry = {
        id: newId(),
        eventId,
        tierId,
        userId: attendeeId,
        attendeeName,
        quantity,
        status: 'waiting',
        createdAt: isoTime(clock.now()),
      };
      if (!await repository.createWaitlistEntry(entry)) {
        throw new DomainError('This attendee is already on the waitlist.', 'ALREADY_ON_WAITLIST');
      }
      return entry;
    },

    async offerAvailableSeats(tierId) {
      return offerAvailableSeats(tierId);
    },

    async expireOffers() {
      const now = isoTime(clock.now());
      const expiredOffers = await repository.listExpiredWaitlistOffers(now);
      let expiredCount = 0;
      for (const offer of expiredOffers) {
        if (await expireOffer(offer, now)) {
          expiredCount += 1;
        }
      }
      return expiredCount;
    },

    async listForUser(userId) {
      const attendeeId = requireText(userId, 'User id');
      await this.expireOffers();
      const entries = await repository.listWaitlistForUser(attendeeId);
      return Promise.all(entries.map(async (entry) => {
        const event = await repository.getEvent(entry.eventId);
        const tier = await repository.getTier(entry.tierId);
        return {
          ...entry,
          eventTitle: event?.title,
          tierName: tier?.name,
        };
      }));
    },

    async accept(userId, offerId) {
      const attendeeId = requireText(userId, 'User id');
      const id = requireText(offerId, 'Waitlist offer id');
      const offer = await repository.getWaitlistOffer(id);
      if (!offer || offer.userId !== attendeeId) {
        throw new DomainError('Waitlist offer was not found.', 'NOT_FOUND');
      }
      if (offer.status === 'expired') {
        throw new DomainError('This waitlist offer has expired.', 'OFFER_EXPIRED');
      }
      if (offer.status !== 'offered') {
        throw new DomainError('This waitlist offer has already been used.', 'INVALID_STATE');
      }

      const nowMilliseconds = clock.now();
      const now = isoTime(nowMilliseconds);
      if (offer.expiresAt <= now) {
        await expireOffer(offer, now);
        throw new DomainError('This waitlist offer has expired.', 'OFFER_EXPIRED');
      }

      const tier = await repository.getTier(offer.tierId);
      let reference = newReference();
      while (await repository.getBookingByReference(reference)) {
        reference = newReference();
      }
      const booking = {
        id: newId(),
        reference,
        eventId: offer.eventId,
        tierId: offer.tierId,
        userId: attendeeId,
        attendeeName: offer.attendeeName,
        quantity: offer.quantity,
        totalCents: tier.priceCents * offer.quantity,
        refundCents: 0,
        status: 'pending',
        createdAt: now,
        holdExpiresAt: isoTime(nowMilliseconds + bookingHoldMs),
      };
      const accepted = await repository.acceptWaitlistOffer(id, attendeeId, now, booking);
      if (!accepted) {
        const latestOffer = await repository.getWaitlistOffer(id);
        if (latestOffer?.status === 'offered' && latestOffer.expiresAt <= now) {
          await expireOffer(latestOffer, now);
          throw new DomainError('This waitlist offer has expired.', 'OFFER_EXPIRED');
        }
        throw new DomainError('This waitlist offer is no longer available.', 'INVALID_STATE');
      }
      await offerAvailableSeats(offer.tierId);
      return accepted;
    },
  };
}
