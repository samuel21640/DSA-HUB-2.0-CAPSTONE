# Security checklist

- [ ] Keep `.env` and all real secrets out of Git. Use separate, randomly generated `JWT_SECRET` and `TICKET_TOKEN_SECRET` values of at least 32 characters.
- [ ] Store passwords only as per-account scrypt hashes; never log or return passwords or hashes.
- [ ] Sign ticket codes with HMAC-SHA256. Include only the booking reference and issued-at time, and compare signatures in constant time.
- [ ] Authorize check-in on the server for staff only. Accept only paid tickets for the selected event, and atomically change `paid` to `checked_in` so a ticket admits one person once.
- [ ] Limit login and check-in attempts by the connecting IP address. Do not trust a client-supplied forwarding header as the IP.
- [ ] Send a restrictive Content-Security-Policy with no inline scripts, `X-Content-Type-Options: nosniff`, and a `Referrer-Policy` on every response.
- [ ] Run `npm test` locally and in GitHub Actions for every push and pull request.
