import test from 'node:test';
import assert from 'node:assert/strict';
import { createBooking, listEvents } from '../public/js/api.js';
import { setToken } from '../public/js/session.js';

function installBrowserMocks(t, handler) {
  const originalFetch = globalThis.fetch;
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const values = new Map();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
    },
  });
  globalThis.fetch = handler;
  t.after(() => {
    globalThis.fetch = originalFetch;
    if (originalStorage === undefined) {
      delete globalThis.localStorage;
    } else {
      Object.defineProperty(globalThis, 'localStorage', originalStorage);
    }
  });
}

test('browser API fetches event data and sends the saved bearer token with private requests', async (t) => {
  const requests = [];
  installBrowserMocks(t, async (path, options) => {
    requests.push({ path, options });
    return new Response(JSON.stringify(path === '/api/events?q=Jazz'
      ? [{ id: 'event-1' }]
      : { reference: 'BOOK-1' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  });

  assert.deepEqual(await listEvents({ q: 'Jazz' }), [{ id: 'event-1' }]);
  setToken('signed-session-token');
  const booking = await createBooking({
    eventId: 'event-1',
    tierId: 'tier-1',
    attendeeName: 'Ada',
    quantity: 1,
  });
  assert.equal(booking.reference, 'BOOK-1');
  assert.equal(requests[0].options.headers.Authorization, undefined);
  assert.equal(requests[1].options.headers.Authorization, 'Bearer signed-session-token');
  assert.deepEqual(JSON.parse(requests[1].options.body), {
    eventId: 'event-1',
    tierId: 'tier-1',
    attendeeName: 'Ada',
    quantity: 1,
  });
});

test('browser API preserves structured server error codes', async (t) => {
  installBrowserMocks(t, async () => new Response(JSON.stringify({
    error: { code: 'UNAUTHENTICATED', message: 'A valid bearer token is required.' },
  }), {
    status: 401,
    headers: { 'content-type': 'application/json' },
  }));
  await assert.rejects(listEvents(), (error) => (
    error.code === 'UNAUTHENTICATED'
    && error.error.code === 'UNAUTHENTICATED'
  ));
});
