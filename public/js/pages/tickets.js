import {
  acceptWaitlistOffer,
  cancellationQuote,
  cancelBooking,
  listBookings,
  listWaitlist,
  pay,
} from '../api.js';
import { el, formatPrice } from '../ui.js';

const statusMessage = document.querySelector('#status');
const ticketsContainer = document.querySelector('#tickets');
const waitlistContainer = document.querySelector('#waitlist');
let offerTimers = [];

function showStatus(message, kind = 'info') {
  statusMessage.textContent = message;
  statusMessage.className = `notice${kind === 'error' ? ' notice-error' : ''}`;
  statusMessage.hidden = message === '';
}

function renderBooking(booking) {
  const actions = [];
  if (booking.status === 'pending') {
    actions.push(el('button', {
      className: 'button button-primary',
      type: 'button',
      onclick: async (event) => {
        event.currentTarget.disabled = true;
        try {
          await pay(booking.reference);
          await loadTickets();
          showStatus('Payment confirmed.');
        } catch (error) {
          event.currentTarget.disabled = false;
          showStatus(error.message, 'error');
        }
      },
    }, 'Pay now'));
  }
  if (booking.status === 'pending' || booking.status === 'paid') {
    actions.push(el('button', {
      className: 'button button-outline',
      type: 'button',
      onclick: async (event) => {
        event.currentTarget.disabled = true;
        try {
          const quote = await cancellationQuote(booking.reference);
          if (!window.confirm(
            `Cancel this booking? The refund will be ${formatPrice(quote.refundCents)}.`,
          )) {
            event.currentTarget.disabled = false;
            return;
          }
          await cancelBooking(booking.reference);
          await loadTickets();
          showStatus(`Booking cancelled. Refund: ${formatPrice(quote.refundCents)}.`);
        } catch (error) {
          event.currentTarget.disabled = false;
          showStatus(error.message, 'error');
        }
      },
    }, 'Review refund and cancel'));
  }

  return el('article', { className: 'booking-card' }, [
    el('div', {}, [
      el('p', { className: 'eyebrow' }, booking.eventTitle || `Event ${booking.eventId}`),
      el('h2', {}, booking.tierName || `Ticket tier ${booking.tierId}`),
      el('p', {}, `Reference: ${booking.reference}`),
      el('p', {}, `${booking.quantity} ticket${booking.quantity === 1 ? '' : 's'} · ${formatPrice(booking.totalCents)}`),
      el('p', { className: 'booking-status' }, `Status: ${booking.status}`),
    ]),
    el('div', { className: 'booking-actions' }, actions),
  ]);
}

function formatCountdown(milliseconds) {
  const seconds = Math.max(0, Math.ceil(milliseconds / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

function renderWaitlistEntry(entry) {
  const content = [
    el('div', {}, [
      el('p', { className: 'eyebrow' }, `Waitlist · ${entry.status}`),
      el('h3', {}, entry.eventTitle || `Event ${entry.eventId}`),
      el('p', {}, `${entry.tierName || `Ticket tier ${entry.tierId}`} · ${entry.quantity} ticket${entry.quantity === 1 ? '' : 's'}`),
    ]),
  ];
  if (entry.status === 'offered' && entry.offerId && entry.offerExpiresAt) {
    const countdown = el('p', { className: 'booking-status', role: 'status' }, '');
    const accept = el('button', {
      className: 'button button-primary',
      type: 'button',
      onclick: async (event) => {
        event.currentTarget.disabled = true;
        try {
          await acceptWaitlistOffer(entry.offerId);
          await loadTickets();
          showStatus('Waitlist offer accepted. Complete payment from My tickets.');
        } catch (error) {
          event.currentTarget.disabled = false;
          showStatus(error.message || 'The offer could not be accepted.', 'error');
        }
      },
    }, 'Accept offer');
    const updateCountdown = () => {
      const remaining = Date.parse(entry.offerExpiresAt) - Date.now();
      countdown.textContent = remaining <= 0
        ? 'Offer expired'
        : `Offer expires in ${formatCountdown(remaining)}`;
      if (remaining <= 0) {
        accept.disabled = true;
      }
    };
    updateCountdown();
    offerTimers.push(window.setInterval(updateCountdown, 1000));
    content.push(countdown, accept);
  }
  return el('article', { className: 'booking-card' }, content);
}

async function loadTickets() {
  for (const timer of offerTimers) {
    window.clearInterval(timer);
  }
  offerTimers = [];
  ticketsContainer.replaceChildren();
  waitlistContainer.replaceChildren();
  showStatus('Loading your tickets…');
  try {
    const [bookings, entries] = await Promise.all([listBookings(), listWaitlist()]);
    showStatus('');
    if (bookings.length === 0) {
      ticketsContainer.append(el('p', { className: 'empty-state' }, 'You do not have any bookings yet.'));
    } else {
      ticketsContainer.replaceChildren(...bookings.map(renderBooking));
    }
    if (entries.length === 0) {
      waitlistContainer.append(el('p', { className: 'empty-state' }, 'You are not on any waitlists.'));
    } else {
      waitlistContainer.replaceChildren(...entries.map(renderWaitlistEntry));
    }
  } catch (error) {
    showStatus(error.message || 'Your tickets could not be loaded.', 'error');
  }
}

loadTickets();
