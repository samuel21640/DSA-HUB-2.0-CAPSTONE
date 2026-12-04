import { randomUUID } from 'node:crypto';
import { DomainError } from '../domain/errors.js';

function copy(record) {
  return record === undefined ? undefined : { ...record };
}

export function createMemoryRepository() {
  const events = new Map();
  const tiers = new Map();
  const bookings = new Map();
  const users = new Map();
  const waitlistEntries = new Map();
  const waitlistOffers = new Map();

  return {
    async createUser(user) {
      if ([...users.values()].some((item) => item.email === user.email)) {
        return false;
      }
      users.set(user.id, copy(user));
      return true;
    },

    async getUserByEmail(email) {
      const user = [...users.values()].find((item) => item.email === email);
      return copy(user);
    },

    async getUserById(id) {
      return copy(users.get(id));
    },

    async saveEvent(event) {
      events.set(event.id, copy(event));
      return copy(event);
    },

    async getEvent(id) {
      return copy(events.get(id));
    },

    async listEvents() {
      return Array.from(events.values(), copy);
    },

    async saveTier(tier) {
      tiers.set(tier.id, copy(tier));
      return copy(tier);
    },

    async getTier(id) {
      return copy(tiers.get(id));
    },

    async reserveTierSeats(id, quantity) {
      const tier = tiers.get(id);
      if (!tier || tier.available < quantity) {
        throw new DomainError('There are not enough tickets remaining.', 'SOLD_OUT');
      }
      tier.available -= quantity;
      tier.sold += quantity;
      return copy(tier);
    },

    async listTiersForEvent(eventId) {
      return Array.from(tiers.values())
        .filter((tier) => tier.eventId === eventId)
        .map(copy);
    },

    async saveBooking(booking) {
      bookings.set(booking.reference, copy(booking));
      return copy(booking);
    },

    async getBookingByReference(reference) {
      return copy(bookings.get(reference));
    },

    async checkInBooking(reference, eventId, checkedInAt) {
      const booking = bookings.get(reference);
      if (!booking || booking.eventId !== eventId || booking.status !== 'paid') {
        return false;
      }
      booking.status = 'checked_in';
      booking.checkedInAt = checkedInAt;
      return true;
    },

    async compareAndSetBookingStatus(reference, expectedStatus, status, changes = {}) {
      const booking = bookings.get(reference);
      if (!booking || booking.status !== expectedStatus) {
        return false;
      }
      booking.status = status;
      if (changes.refundCents !== undefined) {
        booking.refundCents = changes.refundCents;
      }
      if (changes.expiredAt !== undefined) {
        booking.expiredAt = changes.expiredAt;
      }
      return true;
    },

    async listExpiredPendingBookings(now) {
      return Array.from(bookings.values())
        .filter((booking) => booking.status === 'pending'
          && booking.holdExpiresAt !== undefined
          && booking.holdExpiresAt <= now)
        .map(copy);
    },

    async listBookingsByUser(userId) {
      return Array.from(bookings.values())
        .filter((booking) => booking.userId === userId)
        .map(copy);
    },

    async releaseTierSeats(tierId, quantity) {
      const tier = tiers.get(tierId);
      if (!tier) {
        throw new DomainError(`Tier "${tierId}" was not found.`, 'NOT_FOUND');
      }
      if (tier.sold < quantity || tier.available + quantity > tier.capacity) {
        throw new DomainError('Releasing seats would violate tier inventory.', 'INVARIANT');
      }
      tier.available += quantity;
      tier.sold -= quantity;
      return copy(tier);
    },

    async createWaitlistEntry(entry) {
      const duplicate = Array.from(waitlistEntries.values()).some((current) => (
        current.tierId === entry.tierId
        && current.userId === entry.userId
        && ['waiting', 'offered'].includes(current.status)
      ));
      if (duplicate) {
        return false;
      }
      waitlistEntries.set(entry.id, copy(entry));
      return true;
    },

    async listWaitingEntries(tierId) {
      return Array.from(waitlistEntries.values())
        .filter((entry) => entry.tierId === tierId && entry.status === 'waiting')
        .map(copy);
    },

    async getActiveOfferForTier(tierId) {
      const offer = Array.from(waitlistOffers.values()).find((current) => (
        current.tierId === tierId && current.status === 'offered'
      ));
      return copy(offer);
    },

    async createWaitlistOffer(entryId, createdAt, expiresAt) {
      const entry = waitlistEntries.get(entryId);
      const activeOffer = entry && Array.from(waitlistOffers.values()).some((current) => (
        current.tierId === entry.tierId && current.status === 'offered'
      ));
      if (!entry || entry.status !== 'waiting' || activeOffer) {
        return undefined;
      }
      const tier = tiers.get(entry.tierId);
      if (!tier || tier.available < entry.quantity) {
        return undefined;
      }
      tier.available -= entry.quantity;
      tier.sold += entry.quantity;
      entry.status = 'offered';
      const offer = {
        id: randomUUID(),
        entryId,
        eventId: entry.eventId,
        tierId: entry.tierId,
        userId: entry.userId,
        attendeeName: entry.attendeeName,
        quantity: entry.quantity,
        status: 'offered',
        createdAt,
        expiresAt,
      };
      waitlistOffers.set(offer.id, copy(offer));
      return copy(offer);
    },

    async getWaitlistOffer(offerId) {
      return copy(waitlistOffers.get(offerId));
    },

    async listWaitlistForUser(userId) {
      return Array.from(waitlistEntries.values())
        .filter((entry) => entry.userId === userId)
        .map((entry) => {
          const offer = Array.from(waitlistOffers.values())
            .find((current) => current.entryId === entry.id);
          return {
            ...copy(entry),
            offerId: offer?.id ?? null,
            offerExpiresAt: offer?.expiresAt ?? null,
          };
        })
        .reverse();
    },

    async expireWaitlistOffer(offerId, now) {
      const offer = waitlistOffers.get(offerId);
      if (!offer || offer.status !== 'offered' || offer.expiresAt > now) {
        return undefined;
      }
      const tier = tiers.get(offer.tierId);
      if (!tier || tier.sold < offer.quantity
        || tier.available + offer.quantity > tier.capacity) {
        throw new DomainError('Expired offer seats could not be released.', 'INVARIANT');
      }
      offer.status = 'expired';
      const entry = waitlistEntries.get(offer.entryId);
      if (entry?.status === 'offered') {
        entry.status = 'expired';
      }
      tier.available += offer.quantity;
      tier.sold -= offer.quantity;
      return copy(offer);
    },

    async listExpiredWaitlistOffers(now) {
      return Array.from(waitlistOffers.values())
        .filter((offer) => offer.status === 'offered' && offer.expiresAt <= now)
        .map(copy);
    },

    async acceptWaitlistOffer(offerId, userId, now, booking) {
      const offer = waitlistOffers.get(offerId);
      if (!offer || offer.userId !== userId || offer.status !== 'offered'
        || offer.expiresAt <= now) {
        return undefined;
      }
      const entry = waitlistEntries.get(offer.entryId);
      if (!entry || entry.status !== 'offered') {
        return undefined;
      }
      offer.status = 'accepted';
      entry.status = 'accepted';
      bookings.set(booking.reference, copy(booking));
      return copy(booking);
    },
  };
}
