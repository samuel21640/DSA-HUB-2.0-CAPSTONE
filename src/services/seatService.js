import { DomainError } from '../domain/errors.js';

export function createSeatService(repository) {
  return {
    async releaseSeats(tierId, quantity) {
      if (!Number.isSafeInteger(quantity) || quantity <= 0) {
        throw new DomainError('Released ticket quantity must be a positive whole number.', 'VALIDATION');
      }
      return repository.releaseTierSeats(tierId, quantity);
    },
  };
}
