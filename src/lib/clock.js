export function createClock({ now = () => Date.now() } = {}) {
  if (typeof now !== 'function') {
    throw new TypeError('Clock now must be a function.');
  }
  return Object.freeze({
    now() {
      const current = now();
      if (!Number.isFinite(current)) {
        throw new TypeError('Clock must return a finite timestamp.');
      }
      return current;
    },
  });
}

export const systemClock = createClock();
