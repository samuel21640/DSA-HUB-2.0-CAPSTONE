# API examples

Start the server with `npm start` after setting distinct `JWT_SECRET` and
`TICKET_TOKEN_SECRET` values, each at least 32 characters long. See
`.env.example`; do not commit real secret values. The default base URL is
`http://localhost:3000`. Replace the token and ids below with values from the
responses.

## 1. Sign up as an organizer

```sh
curl -X POST http://localhost:3000/api/auth/signup \
  -H "content-type: application/json" \
  -d '{"email":"organizer@example.test","password":"event-pass-123","role":"organizer"}'
```

Save the returned `token` as `ORGANIZER_TOKEN`. Signup without a role creates an
attendee. Use `role` set to `attendee` or `staff` for those account types.

## 2. Create an event

```sh
curl -X POST http://localhost:3000/api/events \
  -H "content-type: application/json" \
  -H "Authorization: Bearer ORGANIZER_TOKEN" \
  -d '{"title":"Lagos Tech Meetup","city":"Lagos","venue":"Main Hall","date":"2026-12-05T17:00:00.000Z"}'
```

## 3. Add a ticket tier

```sh
curl -X POST http://localhost:3000/api/events/EVENT_ID/tiers \
  -H "content-type: application/json" \
  -H "Authorization: Bearer ORGANIZER_TOKEN" \
  -d '{"name":"General","priceCents":500000,"capacity":100}'
```

## 4. Publish the event

```sh
curl -X POST http://localhost:3000/api/events/EVENT_ID/publish \
  -H "Authorization: Bearer ORGANIZER_TOKEN"
```

## 5. Search and view published events

```sh
curl "http://localhost:3000/api/events?q=meetup&city=lagos&from=2026-12-01&to=2026-12-31&maxPriceCents=500000&onlyAvailable=true&sortBy=price"
curl "http://localhost:3000/api/events/EVENT_ID"
```

Supported query parameters are `q`, `city`, `from`, `to`, `maxPriceCents`,
`onlyAvailable`, and `sortBy` (`date`, `price`, or `availability`).

## 6. Sign up as an attendee

```sh
curl -X POST http://localhost:3000/api/auth/signup \
  -H "content-type: application/json" \
  -d '{"email":"attendee@example.test","password":"ticket-pass-123","role":"attendee"}'
```

Save the returned `token` as `ATTENDEE_TOKEN`.

## 7. Book tickets

```sh
curl -X POST http://localhost:3000/api/bookings \
  -H "content-type: application/json" \
  -H "Authorization: Bearer ATTENDEE_TOKEN" \
  -d '{"eventId":"EVENT_ID","tierId":"TIER_ID","attendeeName":"Ada","quantity":2}'
```

## 8. Pay for a booking

The mock gateway succeeds by default and does not receive card details.

```sh
curl -X POST http://localhost:3000/api/bookings/BOOKING_REFERENCE/pay \
  -H "Authorization: Bearer ATTENDEE_TOKEN" \
  -H "content-type: application/json" \
  -d '{}'
```

To exercise a decline, request it explicitly. The booking stays pending.

```sh
curl -X POST http://localhost:3000/api/bookings/BOOKING_REFERENCE/pay \
  -H "Authorization: Bearer ATTENDEE_TOKEN" \
  -H "content-type: application/json" \
  -d '{"decline":true}'
```

## 9. List, read or cancel your bookings

```sh
curl http://localhost:3000/api/bookings \
  -H "Authorization: Bearer ATTENDEE_TOKEN"
curl http://localhost:3000/api/bookings/BOOKING_REFERENCE \
  -H "Authorization: Bearer ATTENDEE_TOKEN"
curl -X POST http://localhost:3000/api/bookings/BOOKING_REFERENCE/cancel \
  -H "Authorization: Bearer ATTENDEE_TOKEN"
```

## 10. Get the signed-in account

```sh
curl http://localhost:3000/api/auth/me \
  -H "Authorization: Bearer ATTENDEE_TOKEN"
```

## 11. Preview a refund and cancel

The quote uses the server's refund policy. Confirm the amount with the attendee
before sending the cancellation request.

```sh
curl http://localhost:3000/api/bookings/BOOKING_REFERENCE/cancellation-quote \
  -H "Authorization: Bearer ATTENDEE_TOKEN"
curl -X POST http://localhost:3000/api/bookings/BOOKING_REFERENCE/cancel \
  -H "Authorization: Bearer ATTENDEE_TOKEN"
```

The cancellation response includes `refundCents`; unpaid bookings have a zero
refund. A paid booking cannot be cancelled after its event has started.

## 12. Join a waitlist and accept an offer

Join a sold-out tier. The server rejects the request if seats remain or if this
attendee already has an active entry for the tier.

```sh
curl -X POST http://localhost:3000/api/waitlist \
  -H "Authorization: Bearer ATTENDEE_TOKEN" \
  -H "content-type: application/json" \
  -d '{"eventId":"EVENT_ID","tierId":"TIER_ID","attendeeName":"Ada","quantity":1}'
```

List your entries to check for an offer, then accept it before `offerExpiresAt`.
Accepting creates a pending booking that can be paid through the booking API.

```sh
curl http://localhost:3000/api/waitlist \
  -H "Authorization: Bearer ATTENDEE_TOKEN"
curl -X POST http://localhost:3000/api/waitlist/OFFER_ID/accept \
  -H "Authorization: Bearer ATTENDEE_TOKEN"
```

## 13. Check in a paid ticket

The attendee's booking list includes a `ticketToken` for each paid booking.
The signed token contains only the booking reference and issue time. Give the
staff account's bearer token to the check-in page, then submit that code with
the event ID:

```sh
curl -X POST http://localhost:3000/api/checkin \
  -H "Authorization: Bearer STAFF_TOKEN" \
  -H "content-type: application/json" \
  -d '{"eventId":"EVENT_ID","code":"TICKET_TOKEN"}'
```

Only staff can use this route. A repeated scan returns `DUPLICATE_CHECKIN`
with `firstUsedAt`. Login and check-in attempts are rate-limited per connecting
IP address.
