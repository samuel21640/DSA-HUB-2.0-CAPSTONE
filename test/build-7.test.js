import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../src/db/connection.js';
import { createMemoryRepository } from '../src/repositories/memory.js';
import { createSqliteRepository } from '../src/repositories/sqlite.js';
import { hashPassword, verifyPassword } from '../src/lib/password.js';
import { signToken } from '../src/lib/token.js';
import { createAuthService } from '../src/services/authService.js';
import { createServerApp, startServer } from '../src/server.js';

const TEST_SECRET = 'build-seven-test-secret-with-at-least-32-characters';
const TEST_TICKET_SECRET = 'build-seven-ticket-secret-with-at-least-32-chars';

async function startTestServer(t) {
  const server = startServer({
    port: 0,
    app: createServerApp({
      repository: createMemoryRepository(),
      tokenSecret: TEST_SECRET,
      ticketTokenSecret: TEST_TICKET_SECRET,
    }),
  });
  await once(server, 'listening');
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  }));
  return `http://127.0.0.1:${server.address().port}`;
}

async function postJson(baseUrl, route, payload, token) {
  return fetch(`${baseUrl}${route}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(payload),
  });
}

async function signup(baseUrl, email, role = 'attendee') {
  const response = await postJson(baseUrl, '/api/auth/signup', {
    email,
    password: 'a-safe-password',
    role,
  });
  assert.equal(response.status, 201);
  return response.json();
}

test('password hashes use per-password salts and verify without exposing plaintext', async () => {
  const firstHash = await hashPassword('a-safe-password');
  const secondHash = await hashPassword('a-safe-password');
  assert.notEqual(firstHash, secondHash);
  assert.notEqual(firstHash, 'a-safe-password');
  assert.equal(await verifyPassword('a-safe-password', firstHash), true);
  assert.equal(await verifyPassword('wrong-password', firstHash), false);
  assert.equal(await verifyPassword('a-safe-password', 'not-a-scrypt-hash'), false);
});

test('signup and login return safe user details and identical credential errors', async (t) => {
  const baseUrl = await startTestServer(t);
  const created = await signup(baseUrl, 'ada@example.test');
  assert.equal(created.user.role, 'attendee');
  assert.equal(typeof created.token, 'string');
  assert.equal(JSON.stringify(created).includes('a-safe-password'), false);
  assert.equal(Object.hasOwn(created.user, 'password'), false);
  assert.equal(Object.hasOwn(created.user, 'passwordHash'), false);

  const shortPassword = await postJson(baseUrl, '/api/auth/signup', {
    email: 'short@example.test',
    password: 'short',
    role: 'attendee',
  });
  assert.equal(shortPassword.status, 400);
  assert.equal((await shortPassword.json()).error.code, 'VALIDATION');
  const invalidRole = await postJson(baseUrl, '/api/auth/signup', {
    email: 'role@example.test',
    password: 'a-safe-password',
    role: 'admin',
  });
  assert.equal(invalidRole.status, 400);
  assert.equal((await invalidRole.json()).error.code, 'VALIDATION');

  const duplicate = await postJson(baseUrl, '/api/auth/signup', {
    email: 'ADA@example.test',
    password: 'a-safe-password',
    role: 'attendee',
  });
  assert.equal(duplicate.status, 409);
  assert.equal((await duplicate.json()).error.code, 'EMAIL_TAKEN');

  const successfulLogin = await postJson(baseUrl, '/api/auth/login', {
    email: 'ada@example.test',
    password: 'a-safe-password',
  });
  assert.equal(successfulLogin.status, 200);
  assert.equal((await successfulLogin.json()).user.id, created.user.id);

  const wrongPassword = await postJson(baseUrl, '/api/auth/login', {
    email: 'ada@example.test',
    password: 'wrong-password',
  });
  const unknownEmail = await postJson(baseUrl, '/api/auth/login', {
    email: 'nobody@example.test',
    password: 'wrong-password',
  });
  assert.equal(wrongPassword.status, 401);
  const wrongPasswordPayload = await wrongPassword.json();
  const unknownEmailPayload = await unknownEmail.json();
  assert.deepEqual(wrongPasswordPayload, unknownEmailPayload);
  assert.equal(wrongPasswordPayload.error.code, 'INVALID_CREDENTIALS');
});

test('bad and expired bearer tokens are unauthenticated', async (t) => {
  const baseUrl = await startTestServer(t);
  const expiredToken = signToken(
    { sub: 'expired-user', role: 'attendee' },
    { secret: TEST_SECRET, expiresInSeconds: 1, now: 0 },
  );
  const badTokenResponse = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { authorization: 'Bearer not-a-token' },
  });
  const expiredResponse = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { authorization: `Bearer ${expiredToken}` },
  });
  assert.equal(badTokenResponse.status, 401);
  assert.equal((await badTokenResponse.json()).error.code, 'UNAUTHENTICATED');
  assert.equal(expiredResponse.status, 401);
  assert.equal((await expiredResponse.json()).error.code, 'UNAUTHENTICATED');

  const alteredAlgorithm = `eyJhbGciOiJub25lIn0.${Buffer.from(JSON.stringify({
    sub: 'forged-user',
    role: 'attendee',
    exp: Math.floor(Date.now() / 1000) + 60,
  })).toString('base64url')}.signature`;
  const alteredHeaderResponse = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { authorization: `Bearer ${alteredAlgorithm}` },
  });
  assert.equal(alteredHeaderResponse.status, 401);
  assert.equal((await alteredHeaderResponse.json()).error.code, 'UNAUTHENTICATED');
});

test('server role checks block attendees from organizer actions', async (t) => {
  const baseUrl = await startTestServer(t);
  const attendee = await signup(baseUrl, 'attendee@example.test');
  const organizerA = await signup(baseUrl, 'organizer-a@example.test', 'organizer');
  const organizerB = await signup(baseUrl, 'organizer-b@example.test', 'organizer');
  const response = await postJson(baseUrl, '/api/events', {
    title: 'Private draft',
    city: 'Lagos',
    venue: 'Main Hall',
    date: '2027-01-01',
  }, attendee.token);
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error.code, 'FORBIDDEN');

  const ownedEventResponse = await postJson(baseUrl, '/api/events', {
    title: 'Organizer A draft',
    city: 'Lagos',
    venue: 'Main Hall',
    date: '2027-01-02',
  }, organizerA.token);
  const ownedEvent = await ownedEventResponse.json();
  const otherOrganizerEdit = await postJson(
    baseUrl,
    `/api/events/${ownedEvent.id}/publish`,
    {},
    organizerB.token,
  );
  assert.equal(otherOrganizerEdit.status, 403);
  assert.equal((await otherOrganizerEdit.json()).error.code, 'FORBIDDEN');
});

test('attendees can only read and cancel their own bookings', async (t) => {
  const baseUrl = await startTestServer(t);
  const organizer = await signup(baseUrl, 'organizer@example.test', 'organizer');
  const attendeeA = await signup(baseUrl, 'a@example.test');
  const attendeeB = await signup(baseUrl, 'b@example.test');

  const eventResponse = await postJson(baseUrl, '/api/events', {
    title: 'Community Concert',
    city: 'Lagos',
    venue: 'Main Hall',
    date: '2027-01-01T18:00:00.000Z',
  }, organizer.token);
  const event = await eventResponse.json();
  const tierResponse = await postJson(baseUrl, `/api/events/${event.id}/tiers`, {
    name: 'General',
    priceCents: 500,
    capacity: 3,
  }, organizer.token);
  const tier = await tierResponse.json();
  await postJson(baseUrl, `/api/events/${event.id}/publish`, {}, organizer.token);

  const bookingResponse = await postJson(baseUrl, '/api/bookings', {
    eventId: event.id,
    tierId: tier.id,
    attendeeName: 'Ada',
    quantity: 1,
  }, attendeeA.token);
  const booking = await bookingResponse.json();

  const otherRead = await fetch(`${baseUrl}/api/bookings/${booking.reference}`, {
    headers: { authorization: `Bearer ${attendeeB.token}` },
  });
  assert.equal(otherRead.status, 404);
  assert.equal((await otherRead.json()).error.code, 'NOT_FOUND');
  const otherCancel = await postJson(
    baseUrl,
    `/api/bookings/${booking.reference}/cancel`,
    undefined,
    attendeeB.token,
  );
  assert.equal(otherCancel.status, 404);
  assert.equal((await otherCancel.json()).error.code, 'NOT_FOUND');

  const ownRead = await fetch(`${baseUrl}/api/bookings/${booking.reference}`, {
    headers: { authorization: `Bearer ${attendeeA.token}` },
  });
  assert.equal(ownRead.status, 200);
  const otherList = await fetch(`${baseUrl}/api/bookings`, {
    headers: { authorization: `Bearer ${attendeeB.token}` },
  });
  assert.deepEqual(await otherList.json(), []);
});

test('SQLite upgrades an existing users table with credential and role columns', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'event-ticketing-auth-db-'));
  const filename = path.join(directory, 'ticketing.sqlite');
  const oldDatabase = new DatabaseSync(filename);
  oldDatabase.exec(`
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT UNIQUE
    );
    INSERT INTO users (id, name, email) VALUES ('old-user', 'Old User', 'old@example.test');
  `);
  oldDatabase.close();
  let database;
  t.after(async () => {
    database?.close();
    await rm(directory, { recursive: true, force: true });
  });
  database = openDatabase({ filename });
  const oldUser = database.prepare('SELECT role, password_hash FROM users WHERE id = ?')
    .get('old-user');
  assert.equal(oldUser.role, 'attendee');
  assert.equal(oldUser.password_hash, null);
});

test('SQLite persists a password hash and can authenticate the account after reopening', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'event-ticketing-auth-persist-'));
  const filename = path.join(directory, 'ticketing.sqlite');
  let repository;
  let database;
  t.after(async () => {
    if (repository) {
      repository.close();
    } else {
      database?.close();
    }
    await rm(directory, { recursive: true, force: true });
  });
  database = openDatabase({ filename });
  repository = createSqliteRepository(database);
  const authService = createAuthService(repository, { secret: TEST_SECRET });
  const registered = await authService.signup({
    email: 'persisted@example.test',
    password: 'a-safe-password',
    role: 'staff',
  });
  repository.close();
  repository = null;

  database = openDatabase({ filename });
  repository = createSqliteRepository(database);
  const persistedHash = database.prepare('SELECT password_hash FROM users WHERE email = ?')
    .get('persisted@example.test').password_hash;
  assert.notEqual(persistedHash, 'a-safe-password');
  assert.match(persistedHash, /^scrypt\$/);
  const authenticated = await createAuthService(repository, { secret: TEST_SECRET }).login({
    email: 'persisted@example.test',
    password: 'a-safe-password',
  });
  assert.equal(authenticated.user.id, registered.user.id);
  assert.equal(authenticated.user.role, 'staff');
});
