import { getToken } from './session.js';

async function request(path, { method = 'GET', body } = {}) {
  const headers = {};
  const token = getToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
  }

  const response = await fetch(path, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error('The server returned an invalid response.');
  }
  if (!response.ok) {
    const error = new Error(payload.error?.message || 'The request could not be completed.');
    error.code = payload.error?.code;
    error.error = payload.error;
    throw error;
  }
  return payload;
}

function queryString(criteria) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(criteria)) {
    if (value !== undefined && value !== null && value !== '') {
      query.set(key, String(value));
    }
  }
  const serialized = query.toString();
  return serialized ? `?${serialized}` : '';
}

export const signup = (details) => request('/api/auth/signup', {
  method: 'POST',
  body: details,
});
export const login = (credentials) => request('/api/auth/login', {
  method: 'POST',
  body: credentials,
});
export const getMe = () => request('/api/auth/me');
export const listEvents = (criteria = {}) => request(`/api/events${queryString(criteria)}`);
export const getEvent = (eventId) => request(`/api/events/${encodeURIComponent(eventId)}`);
export const createBooking = (details) => request('/api/bookings', {
  method: 'POST',
  body: details,
});
export const listBookings = () => request('/api/bookings');
export const getBooking = (reference) => request(`/api/bookings/${encodeURIComponent(reference)}`);
export const cancellationQuote = (reference) => request(
  `/api/bookings/${encodeURIComponent(reference)}/cancellation-quote`,
);
export const pay = (reference, options = {}) => request(
  `/api/bookings/${encodeURIComponent(reference)}/pay`,
  { method: 'POST', body: options },
);
export const cancelBooking = (reference) => request(
  `/api/bookings/${encodeURIComponent(reference)}/cancel`,
  { method: 'POST' },
);
export const joinWaitlist = (details) => request('/api/waitlist', {
  method: 'POST',
  body: details,
});
export const listWaitlist = () => request('/api/waitlist');
export const acceptWaitlistOffer = (offerId) => request(
  `/api/waitlist/${encodeURIComponent(offerId)}/accept`,
  { method: 'POST' },
);
export const checkInTicket = (code, eventId) => request('/api/checkin', {
  method: 'POST',
  body: { code, eventId },
});
export const listMyEvents = () => request('/api/events/mine');
export const createEvent = (details) => request('/api/events', {
  method: 'POST',
  body: details,
});
export const addTier = (eventId, details) => request(
  `/api/events/${encodeURIComponent(eventId)}/tiers`,
  { method: 'POST', body: details },
);
export const publishEvent = (eventId) => request(
  `/api/events/${encodeURIComponent(eventId)}/publish`,
  { method: 'POST' },
);
