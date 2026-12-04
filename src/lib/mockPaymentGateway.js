export function createMockPaymentGateway() {
  return {
    async charge({ decline = false } = {}) {
      return decline ? { status: 'declined' } : { status: 'success' };
    },

    async refund({ amountCents, bookingReference }) {
      if (!Number.isSafeInteger(amountCents) || amountCents < 0
        || typeof bookingReference !== 'string' || bookingReference.length === 0) {
        throw new TypeError('A refund requires a booking reference and a whole-cent amount.');
      }
      return { status: 'success', amountCents, bookingReference };
    },
  };
}
