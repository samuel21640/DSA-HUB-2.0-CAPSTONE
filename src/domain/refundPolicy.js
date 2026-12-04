import { DomainError } from './errors.js';

const DAY_MS = 24 * 60 * 60 * 1000;

function timestamp(value, label) {
  const parsed = value instanceof Date
    ? value.getTime()
    : typeof value === 'number'
      ? value
      : typeof value === 'string'
        ? Date.parse(value)
        : NaN;
  if (!Number.isFinite(parsed)) {
    throw new DomainError(`${label} must be a valid date or timestamp.`, 'VALIDATION');
  }
  return parsed;
}

export function calculateRefund({ amountCents, startsAt, now }) {
  if (!Number.isSafeInteger(amountCents) || amountCents < 0) {
    throw new DomainError('Refund amount must be a non-negative whole number of cents.', 'VALIDATION');
  }
  const eventStart = timestamp(startsAt, 'Event start');
  const currentTime = timestamp(now, 'Current time');
  if (currentTime >= eventStart) {
    throw new DomainError('An event that has started cannot be refunded.', 'EVENT_STARTED');
  }

  const timeUntilStart = eventStart - currentTime;
  if (timeUntilStart >= 7 * DAY_MS) {
    return amountCents;
  }
  if (timeUntilStart >= 2 * DAY_MS) {
    return Math.floor(amountCents / 2);
  }
  return 0;
}
