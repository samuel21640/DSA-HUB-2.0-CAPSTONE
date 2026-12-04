import { systemClock } from '../lib/clock.js';

function isoTime(milliseconds) {
  return new Date(milliseconds).toISOString();
}

export async function runMaintenance({
  repository,
  seatService,
  waitlistService,
  clock = systemClock,
}) {
  const now = isoTime(clock.now());
  const expiredBookings = await repository.listExpiredPendingBookings(now);
  let cancelledBookings = 0;

  for (const booking of expiredBookings) {
    const changed = await repository.compareAndSetBookingStatus(
      booking.reference,
      'pending',
      'cancelled',
      { refundCents: 0, expiredAt: now },
    );
    if (!changed) {
      continue;
    }
    await seatService.releaseSeats(booking.tierId, booking.quantity);
    await waitlistService.offerAvailableSeats(booking.tierId);
    cancelledBookings += 1;
  }

  const expiredOffers = await waitlistService.expireOffers();
  return { cancelledBookings, expiredOffers };
}
