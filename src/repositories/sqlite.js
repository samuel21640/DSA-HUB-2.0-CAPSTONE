import { randomUUID } from 'node:crypto';
import { openDatabase } from '../db/connection.js';
import { DomainError } from '../domain/errors.js';

function mapEvent(row) {
  if (!row) return undefined;
  return {
    id: row.id,
    title: row.title,
    name: row.title,
    city: row.city,
    venue: row.venue,
    date: row.date,
    organizerId: row.organizer_id,
    published: row.published === 1,
    status: row.status,
  };
}

function mapTier(row) {
  if (!row) return undefined;
  return {
    id: row.id,
    eventId: row.event_id,
    name: row.name,
    priceCents: row.price_cents,
    capacity: row.capacity,
    available: row.available,
    sold: row.sold,
  };
}

function mapBooking(row) {
  if (!row) return undefined;
  return {
    id: row.id,
    reference: row.reference,
    eventId: row.event_id,
    tierId: row.tier_id,
    userId: row.user_id,
    attendeeName: row.attendee_name,
    quantity: row.quantity,
    totalCents: row.total_cents,
    refundCents: row.refund_cents,
    status: row.status,
    createdAt: row.created_at,
    holdExpiresAt: row.hold_expires_at,
    expiredAt: row.expired_at,
    checkedInAt: row.checked_in_at,
  };
}

function mapWaitlistEntry(row) {
  if (!row) return undefined;
  return {
    id: row.id,
    eventId: row.event_id,
    tierId: row.tier_id,
    userId: row.user_id,
    attendeeName: row.attendee_name,
    quantity: row.quantity,
    status: row.status,
    createdAt: row.created_at,
    offerId: row.offer_id ?? null,
    offerExpiresAt: row.offer_expires_at ?? null,
  };
}

function mapOffer(row) {
  if (!row) return undefined;
  return {
    id: row.id,
    entryId: row.entry_id,
    eventId: row.event_id,
    tierId: row.tier_id,
    userId: row.user_id,
    attendeeName: row.attendee_name,
    quantity: row.quantity,
    status: row.status,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
  };
}

function transaction(database, action) {
  database.exec('BEGIN IMMEDIATE');
  try {
    const result = action();
    database.exec('COMMIT');
    return result;
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}

function mapUser(row) {
  if (!row) return undefined;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    passwordHash: row.password_hash,
  };
}

export function createSqliteRepository(database = openDatabase()) {
  const insertUser = database.prepare(`
    INSERT INTO users (id, name, email)
    VALUES (?, ?, NULL)
    ON CONFLICT (id) DO NOTHING
  `);
  const createUser = database.prepare(`
    INSERT INTO users (id, name, email, password_hash, role)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (email) DO NOTHING
  `);
  const getUserByEmail = database.prepare('SELECT * FROM users WHERE email = ?');
  const getUserById = database.prepare('SELECT * FROM users WHERE id = ?');
  const saveEvent = database.prepare(`
    INSERT INTO events (id, title, city, venue, date, organizer_id, published, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (id) DO UPDATE SET
      title = excluded.title,
      city = excluded.city,
      venue = excluded.venue,
      date = excluded.date,
      organizer_id = excluded.organizer_id,
      published = excluded.published,
      status = excluded.status
  `);
  const getEvent = database.prepare('SELECT * FROM events WHERE id = ?');
  const listEvents = database.prepare('SELECT * FROM events ORDER BY rowid');
  const saveTier = database.prepare(`
    INSERT INTO ticket_tiers (id, event_id, name, price_cents, capacity, available, sold)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (id) DO UPDATE SET
      event_id = excluded.event_id,
      name = excluded.name,
      price_cents = excluded.price_cents,
      capacity = excluded.capacity,
      available = excluded.available,
      sold = excluded.sold
  `);
  const getTier = database.prepare('SELECT * FROM ticket_tiers WHERE id = ?');
  const reserveTierSeats = database.prepare(`
    UPDATE ticket_tiers
    SET sold = sold + ?, available = available - ?
    WHERE id = ? AND sold + ? <= capacity
  `);
  const listTiersForEvent = database.prepare(
    'SELECT * FROM ticket_tiers WHERE event_id = ? ORDER BY rowid',
  );
  const saveBooking = database.prepare(`
    INSERT INTO bookings (
      id, reference, event_id, tier_id, user_id, attendee_name, quantity, total_cents,
      status, refund_cents, created_at, hold_expires_at, expired_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (reference) DO UPDATE SET
      id = excluded.id,
      event_id = excluded.event_id,
      tier_id = excluded.tier_id,
      user_id = excluded.user_id,
      attendee_name = excluded.attendee_name,
      quantity = excluded.quantity,
      total_cents = excluded.total_cents,
      status = excluded.status,
      refund_cents = excluded.refund_cents,
      created_at = excluded.created_at,
      hold_expires_at = excluded.hold_expires_at,
      expired_at = excluded.expired_at
  `);
  const getBookingByReference = database.prepare('SELECT * FROM bookings WHERE reference = ?');
  const checkInBooking = database.prepare(`
    UPDATE bookings
    SET status = 'checked_in', checked_in_at = ?
    WHERE reference = ? AND event_id = ? AND status = 'paid'
  `);
  const listBookingsByUser = database.prepare(
    'SELECT * FROM bookings WHERE user_id = ? ORDER BY rowid DESC',
  );
  const setBookingStatus = database.prepare(`
    UPDATE bookings
    SET status = ?,
      refund_cents = CASE WHEN ? IS NULL THEN refund_cents ELSE ? END,
      expired_at = CASE WHEN ? IS NULL THEN expired_at ELSE ? END
    WHERE reference = ? AND status = ?
  `);
  const listExpiredBookings = database.prepare(`
    SELECT * FROM bookings
    WHERE status = 'pending' AND hold_expires_at IS NOT NULL AND hold_expires_at <= ?
    ORDER BY hold_expires_at, rowid
  `);
  const releaseTierSeats = database.prepare(`
    UPDATE ticket_tiers
    SET available = available + ?, sold = sold - ?
    WHERE id = ? AND sold >= ?
  `);
  const listWaitingEntries = database.prepare(`
    SELECT * FROM waitlist_entries
    WHERE tier_id = ? AND status = 'waiting'
    ORDER BY created_at, rowid
  `);
  const getWaitlistEntry = database.prepare('SELECT * FROM waitlist_entries WHERE id = ?');
  const getActiveOfferForTier = database.prepare(`
    SELECT * FROM waitlist_offers
    WHERE tier_id = ? AND status = 'offered'
    ORDER BY created_at, rowid LIMIT 1
  `);
  const getWaitlistOffer = database.prepare(`
    SELECT offers.*, entries.attendee_name
    FROM waitlist_offers AS offers
    JOIN waitlist_entries AS entries ON entries.id = offers.entry_id
    WHERE offers.id = ?
  `);
  const listExpiredOffers = database.prepare(`
    SELECT * FROM waitlist_offers
    WHERE status = 'offered' AND expires_at <= ?
    ORDER BY expires_at, rowid
  `);
  const listWaitlistForUser = database.prepare(`
    SELECT entries.*, offers.id AS offer_id, offers.expires_at AS offer_expires_at
    FROM waitlist_entries AS entries
    LEFT JOIN waitlist_offers AS offers ON offers.entry_id = entries.id
    WHERE entries.user_id = ?
    ORDER BY entries.created_at DESC, entries.rowid DESC
  `);
  const insertWaitlistOffer = database.prepare(`
    INSERT INTO waitlist_offers (
      id, entry_id, event_id, tier_id, user_id, quantity, status, created_at, expires_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'offered', ?, ?)
  `);
  const reserveTierForOffer = database.prepare(`
    UPDATE ticket_tiers
    SET available = available - ?, sold = sold + ?
    WHERE id = ? AND available >= ?
  `);
  const markWaitlistEntry = database.prepare(`
    UPDATE waitlist_entries SET status = ? WHERE id = ? AND status = ?
  `);
  const updateOfferStatus = database.prepare(`
    UPDATE waitlist_offers SET status = ?
    WHERE id = ? AND status = 'offered' AND expires_at <= ?
  `);
  const markOfferAccepted = database.prepare(`
    UPDATE waitlist_offers SET status = 'accepted'
    WHERE id = ? AND user_id = ? AND status = 'offered' AND expires_at > ?
  `);

  return {
    async createUser(user) {
      return createUser.run(
        user.id,
        user.name,
        user.email,
        user.passwordHash,
        user.role,
      ).changes === 1;
    },

    async getUserByEmail(email) {
      return mapUser(getUserByEmail.get(email));
    },

    async getUserById(id) {
      return mapUser(getUserById.get(id));
    },

    async saveEvent(event) {
      insertUser.run(event.organizerId, 'Organizer');
      saveEvent.run(
        event.id,
        event.title ?? event.name,
        event.city,
        event.venue,
        event.date,
        event.organizerId,
        event.published ? 1 : 0,
        event.status,
      );
      return { ...event };
    },

    async getEvent(id) {
      return mapEvent(getEvent.get(id));
    },

    async listEvents() {
      return listEvents.all().map(mapEvent);
    },

    async saveTier(tier) {
      saveTier.run(
        tier.id,
        tier.eventId,
        tier.name,
        tier.priceCents,
        tier.capacity,
        tier.available,
        tier.sold,
      );
      return { ...tier };
    },

    async getTier(id) {
      return mapTier(getTier.get(id));
    },

    async reserveTierSeats(id, quantity) {
      const result = reserveTierSeats.run(quantity, quantity, id, quantity);
      if (result.changes === 0) {
        throw new DomainError('There are not enough tickets remaining.', 'SOLD_OUT');
      }
      return mapTier(getTier.get(id));
    },

    async listTiersForEvent(eventId) {
      return listTiersForEvent.all(eventId).map(mapTier);
    },

    async saveBooking(booking) {
      insertUser.run(booking.userId, booking.attendeeName);
      saveBooking.run(
        booking.id,
        booking.reference,
        booking.eventId,
        booking.tierId,
        booking.userId,
        booking.attendeeName,
        booking.quantity,
        booking.totalCents,
        booking.status,
        booking.refundCents ?? 0,
        booking.createdAt ?? '',
        booking.holdExpiresAt ?? null,
        booking.expiredAt ?? null,
      );
      return { ...booking };
    },

    async getBookingByReference(reference) {
      return mapBooking(getBookingByReference.get(reference));
    },

    async checkInBooking(reference, eventId, checkedInAt) {
      return checkInBooking.run(checkedInAt, reference, eventId).changes === 1;
    },

    async listBookingsByUser(userId) {
      return listBookingsByUser.all(userId).map(mapBooking);
    },

    async compareAndSetBookingStatus(reference, expectedStatus, status, changes = {}) {
      return setBookingStatus.run(
        status,
        changes.refundCents ?? null,
        changes.refundCents ?? null,
        changes.expiredAt ?? null,
        changes.expiredAt ?? null,
        reference,
        expectedStatus,
      ).changes === 1;
    },

    async listExpiredPendingBookings(now) {
      return listExpiredBookings.all(now).map(mapBooking);
    },

    async releaseTierSeats(tierId, quantity) {
      const result = releaseTierSeats.run(quantity, quantity, tierId, quantity);
      if (result.changes === 0) {
        if (!getTier.get(tierId)) {
          throw new DomainError(`Tier "${tierId}" was not found.`, 'NOT_FOUND');
        }
        throw new DomainError('Releasing seats would violate tier inventory.', 'INVARIANT');
      }
      return mapTier(getTier.get(tierId));
    },

    async createWaitlistEntry(entry) {
      const result = database.prepare(`
        INSERT INTO waitlist_entries (
          id, event_id, tier_id, user_id, attendee_name, quantity, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'waiting', ?)
        ON CONFLICT DO NOTHING
      `).run(
        entry.id,
        entry.eventId,
        entry.tierId,
        entry.userId,
        entry.attendeeName,
        entry.quantity,
        entry.createdAt,
      );
      return result.changes === 1;
    },

    async listWaitingEntries(tierId) {
      return listWaitingEntries.all(tierId).map(mapWaitlistEntry);
    },

    async getActiveOfferForTier(tierId) {
      return mapOffer(getActiveOfferForTier.get(tierId));
    },

    async createWaitlistOffer(entryId, createdAt, expiresAt) {
      return transaction(database, () => {
        const entryRow = getWaitlistEntry.get(entryId);
        if (!entryRow || entryRow.status !== 'waiting'
          || getActiveOfferForTier.get(entryRow.tier_id)) {
          return undefined;
        }
        const reserved = reserveTierForOffer.run(
          entryRow.quantity,
          entryRow.quantity,
          entryRow.tier_id,
          entryRow.quantity,
        );
        if (reserved.changes !== 1) {
          return undefined;
        }
        if (markWaitlistEntry.run('offered', entryId, 'waiting').changes !== 1) {
          throw new DomainError('Waitlist entry changed while making an offer.', 'INVALID_STATE');
        }
        const offer = {
          id: randomUUID(),
          entryId,
          eventId: entryRow.event_id,
          tierId: entryRow.tier_id,
          userId: entryRow.user_id,
          attendeeName: entryRow.attendee_name,
          quantity: entryRow.quantity,
          status: 'offered',
          createdAt,
          expiresAt,
        };
        insertWaitlistOffer.run(
          offer.id,
          offer.entryId,
          offer.eventId,
          offer.tierId,
          offer.userId,
          offer.quantity,
          offer.createdAt,
          offer.expiresAt,
        );
        return offer;
      });
    },

    async getWaitlistOffer(offerId) {
      return mapOffer(getWaitlistOffer.get(offerId));
    },

    async listWaitlistForUser(userId) {
      return listWaitlistForUser.all(userId).map(mapWaitlistEntry);
    },

    async expireWaitlistOffer(offerId, now) {
      return transaction(database, () => {
        const offer = getWaitlistOffer.get(offerId);
        if (!offer || offer.status !== 'offered' || offer.expires_at > now) {
          return undefined;
        }
        if (updateOfferStatus.run('expired', offerId, now).changes !== 1) {
          return undefined;
        }
        markWaitlistEntry.run('expired', offer.entry_id, 'offered');
        const released = releaseTierSeats.run(
          offer.quantity,
          offer.quantity,
          offer.tier_id,
          offer.quantity,
        );
        if (released.changes !== 1) {
          throw new DomainError('Expired offer seats could not be released.', 'INVARIANT');
        }
        return mapOffer({ ...offer, status: 'expired' });
      });
    },

    async listExpiredWaitlistOffers(now) {
      return listExpiredOffers.all(now).map(mapOffer);
    },

    async acceptWaitlistOffer(offerId, userId, now, booking) {
      return transaction(database, () => {
        const offer = getWaitlistOffer.get(offerId);
        if (!offer || offer.user_id !== userId || offer.status !== 'offered'
          || offer.expires_at <= now) {
          return undefined;
        }
        if (markOfferAccepted.run(offerId, userId, now).changes !== 1) {
          return undefined;
        }
        if (markWaitlistEntry.run('accepted', offer.entry_id, 'offered').changes !== 1) {
          throw new DomainError('Waitlist entry changed while accepting an offer.', 'INVALID_STATE');
        }
        insertUser.run(booking.userId, booking.attendeeName);
        saveBooking.run(
          booking.id,
          booking.reference,
          booking.eventId,
          booking.tierId,
          booking.userId,
          booking.attendeeName,
          booking.quantity,
          booking.totalCents,
          booking.status,
          booking.refundCents ?? 0,
          booking.createdAt ?? '',
          booking.holdExpiresAt ?? null,
          booking.expiredAt ?? null,
        );
        return { ...booking };
      });
    },

    close() {
      database.close();
    },
  };
}
