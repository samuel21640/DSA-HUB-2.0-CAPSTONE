import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const DATABASE_PATH = fileURLToPath(new URL('../../data/event-ticketing.sqlite', import.meta.url));
const SCHEMA_PATH = fileURLToPath(new URL('./schema.sql', import.meta.url));
const SCHEMA = readFileSync(SCHEMA_PATH, 'utf8');

export function openDatabase({ filename = DATABASE_PATH } = {}) {
  if (filename !== ':memory:') {
    mkdirSync(path.dirname(path.resolve(filename)), { recursive: true });
  }

  const database = new DatabaseSync(filename);
  database.exec('PRAGMA foreign_keys = ON');
  database.exec(SCHEMA);
  const userColumns = new Set(database.prepare('PRAGMA table_info(users)').all()
    .map((column) => column.name));
  if (!userColumns.has('password_hash')) {
    database.exec('ALTER TABLE users ADD COLUMN password_hash TEXT');
  }
  if (!userColumns.has('role')) {
    database.exec(`
      ALTER TABLE users
      ADD COLUMN role TEXT NOT NULL DEFAULT 'attendee'
      CHECK (role IN ('attendee', 'organizer', 'staff'))
    `);
  }
  const bookingColumns = new Set(database.prepare('PRAGMA table_info(bookings)').all()
    .map((column) => column.name));
  if (!bookingColumns.has('refund_cents')) {
    database.exec('ALTER TABLE bookings ADD COLUMN refund_cents INTEGER NOT NULL DEFAULT 0');
  }
  if (!bookingColumns.has('created_at')) {
    database.exec("ALTER TABLE bookings ADD COLUMN created_at TEXT NOT NULL DEFAULT ''");
  }
  if (!bookingColumns.has('hold_expires_at')) {
    database.exec('ALTER TABLE bookings ADD COLUMN hold_expires_at TEXT');
  }
  if (!bookingColumns.has('expired_at')) {
    database.exec('ALTER TABLE bookings ADD COLUMN expired_at TEXT');
  }
  if (!bookingColumns.has('checked_in_at')) {
    database.exec('ALTER TABLE bookings ADD COLUMN checked_in_at TEXT');
  }
  return database;
}
