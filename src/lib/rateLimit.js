const MAX_CLIENTS = 10000;

export function createRateLimiter({
  limit,
  windowMs,
  now = () => Date.now(),
  maxClients = MAX_CLIENTS,
} = {}) {
  if (!Number.isSafeInteger(limit) || limit < 1
    || !Number.isSafeInteger(windowMs) || windowMs < 1
    || typeof now !== 'function'
    || !Number.isSafeInteger(maxClients) || maxClients < 1) {
    throw new TypeError('Rate limiter settings must be positive integers and include a clock function.');
  }

  const clients = new Map();
  let nextPruneAt = 0;

  function prune(currentTime) {
    if (currentTime < nextPruneAt && clients.size < maxClients) {
      return;
    }
    for (const [key, bucket] of clients) {
      if (currentTime - bucket.startedAt >= windowMs) {
        clients.delete(key);
      }
    }
    nextPruneAt = currentTime + Math.min(windowMs, 60 * 1000);
  }

  return Object.freeze({
    consume(clientId) {
      if (typeof clientId !== 'string' || clientId.length === 0) {
        throw new TypeError('Rate limit client id must be a non-empty string.');
      }
      const currentTime = now();
      if (!Number.isFinite(currentTime) || currentTime < 0) {
        throw new TypeError('Rate limiter clock must return a non-negative finite timestamp.');
      }
      prune(currentTime);

      let bucket = clients.get(clientId);
      if (bucket && currentTime - bucket.startedAt >= windowMs) {
        clients.delete(clientId);
        bucket = undefined;
      }
      if (!bucket) {
        if (clients.size >= maxClients) {
          return { allowed: false, retryAfterMs: windowMs };
        }
        bucket = { startedAt: currentTime, count: 0 };
        clients.set(clientId, bucket);
      }
      if (bucket.count >= limit) {
        return {
          allowed: false,
          retryAfterMs: Math.max(1, bucket.startedAt + windowMs - currentTime),
        };
      }

      bucket.count += 1;
      return { allowed: true, retryAfterMs: 0 };
    },
  });
}

export function rateLimitResponse(request, limiter) {
  const result = limiter.consume(request.socket?.remoteAddress ?? 'unknown');
  if (result.allowed) {
    return undefined;
  }
  return {
    statusCode: 429,
    headers: { 'retry-after': String(Math.ceil(result.retryAfterMs / 1000)) },
    body: {
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many attempts. Try again later.',
      },
    },
  };
}
