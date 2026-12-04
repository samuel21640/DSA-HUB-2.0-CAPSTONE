## Build 1
- **What I asked:** I asked the co-pilot to implement the build 1 domain core
- **What came back:** It built the src\domain file and scripts file
- **What was wrong (or "nothing"):** Nothing was wrong

## Build 3
- **What I asked:** I asked the co-pilot to add the architecture diagrams, booking state machine, Node.js HTTP server, port configuration, and tests.
- **What came back:** It added the requested layered design, state transition data, router and static-file server, `/health` endpoint, start script, and Build 3 tests.
- **What was wrong (or "nothing"):** The first state lookup could read inherited object properties for an unknown state name. I changed it to accept only declared own state keys and added a regression test; all tests pass.

## Build 4
- **What I asked:** I asked the co-pilot to add an in-memory repository, injected services, mock payments, REST routes, API examples, and real-server API tests.
- **What came back:** It added the API and tests for event and tier creation, publication, search, booking, payment, and cancellation.
- **What was wrong (or "nothing"):** The first API test exposed that Build 3's state machine allows `paid` to transition to `cancelled`, while Build 4 permits cancellation only for unpaid bookings. I added a Build 4 service rule requiring `pending` before cancellation. A declined payment stays pending, and the focused API tests and full suite pass.

## Build 5
- **What I asked:** I asked the co-pilot to move the repository to SQLite, persist server data, add a one-time seed command, and reproduce the last-ticket overselling race with 50 concurrent booking attempts.
- **What came back:** It added the SQLite schema and repository, switched the server's default repository to SQLite, added seed and oversell scripts, and covered persistence and database constraints with a test.
- **What was wrong (or "nothing"):** The initial API tests assumed each server used an empty in-memory repository. I kept those tests isolated with the memory repository and verified persistence separately. The first demo reproduced overselling: 50 requests succeeded, creating bookings for 99 seats total when only 50 were available. In the follow-up, I moved reservation into one conditional SQLite `UPDATE` and added a 50-request regression test; the demo then showed one success and 49 `SOLD_OUT` results, with 50 seats sold total.
- **Why not a lock variable or a second check:** A JavaScript lock variable only coordinates calls that share that one process and can be bypassed by another server process or direct database writer. A second read/check still has a race between checking capacity and writing it, so only the conditional database update makes checking and reserving one atomic operation.

## Build 7
- **What I asked:** I asked the co-pilot to add password-based signup and login, signed bearer tokens, server-side role and ownership checks, a fetch-based frontend with account, ticket and organizer pages, focused auth tests, and this log entry.
- **What came back:** It added scrypt password hashes, expiring HS256 tokens using `JWT_SECRET`, SQLite user fields with an upgrade path for existing databases, authenticated API routes, and the requested frontend workflows.
- **What was wrong (or "nothing"):** The first full test run found that the SQLite migration test attempted to remove its temporary database before closing the connection. I changed its cleanup to close the database before deleting the directory. API ownership checks return `NOT_FOUND` for another attendee's booking, as specified by the Build 7 prompt.
- **Uncertain rules:** None. New accounts default to attendee when no role is supplied; signup accepts the three roles named in the prompt.

## Build 8
- **What I asked:** I asked the co-pilot to add the refund policy, idempotent cancellation, held waitlist offers, unpaid-booking expiry, scheduled maintenance, API routes, and the attendee UI for refunds and waitlist offers.
- **What came back:** It added an injectable clock, SQLite compare-and-set booking transitions, waitlist persistence and offer holds, a directly callable maintenance job, and refund/waitlist UI and tests.
- **What was wrong (or "nothing"):** The Build 4 integration test still expected paid bookings to be non-cancellable. I updated it to verify the Build 8 refund flow instead. I also added a SQLite-specific test for atomic offer reservation and acceptance, in addition to the memory-backed HTTP tests.
- **Uncertain rules:** The prompt did not specify timer lengths or how to handle a multi-ticket request when fewer seats are released. I used 10 minutes for both booking holds and offers, and strict FIFO with no partial offers or skipping.

## Build 9
- **What I asked:** I asked the co-pilot to add signed ticket codes, staff-only check-in, atomic duplicate prevention, security headers, IP rate limits, CI, and security documentation.
- **What came back:** It added HMAC-signed ticket tokens containing only a booking reference and issue time, a database-atomic check-in update, staff authorization, rate limiting, security headers, and the CI/checklist setup.
- **What was wrong (or "nothing"):** The expected vendored `public/js/qr.js` encoder was not present in the worktree, so I did not guess its API or implement a replacement. QR rendering on `tickets.html` remains pending that file. I added server-side ticket-token delivery for paid bookings and a staff check-in page so the rest of the flow can be completed once the encoder is supplied.
- **Uncertain rules:** The prompt did not specify rate-limit thresholds; I chose 10 login attempts per IP per 15 minutes and 30 check-in attempts per IP per minute.

## Build 6
- **What I asked:** I asked the co-pilot to build the plain HTML, CSS and JavaScript frontend on mock event data, including search, filters, ticket booking and mock payment.
- **What came back:** It added the browse and event pages, accessible DOM helpers, a mock API, styles and focused tests.
- **What was wrong (or "nothing"):** The Build 4 booking response does not include a seat-hold deadline, but Build 6 requires a checkout countdown. I kept all existing booking fields and added a mock-only `holdExpiresAt` value so the countdown, expiry and seat release work together. The hold lasts 10 minutes.
