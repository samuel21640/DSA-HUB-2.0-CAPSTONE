import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { config, MAINTENANCE_INTERVAL_MS } from './config.js';
import { createApp } from './http/app.js';
import { createRouter } from './http/router.js';
import { registerApiRoutes } from './http/apiRoutes.js';
import { registerAuthRoutes } from './routes/auth.js';
import { createMockPaymentGateway } from './lib/mockPaymentGateway.js';
import { createSqliteRepository } from './repositories/sqlite.js';
import { createBookingService } from './services/bookingService.js';
import { createEventService } from './services/eventService.js';
import { createAuthService } from './services/authService.js';
import { systemClock } from './lib/clock.js';
import { createSeatService } from './services/seatService.js';
import { createWaitlistService } from './services/waitlistService.js';
import { runMaintenance } from './jobs/maintenance.js';
import { assertTokenSecret } from './lib/token.js';
import { assertTicketTokenSecret } from './lib/ticketToken.js';
import { createCheckinService } from './services/checkinService.js';
import { createRateLimiter } from './lib/rateLimit.js';

export function createServerApp(options = {}) {
  const {
    repository: suppliedRepository,
    paymentGateway = createMockPaymentGateway(),
    tokenSecret = process.env.JWT_SECRET,
    ticketTokenSecret = process.env.TICKET_TOKEN_SECRET,
    clock = systemClock,
    bookingHoldMs,
    offerDurationMs,
    loginRateLimiter = createRateLimiter({ limit: 10, windowMs: 15 * 60 * 1000 }),
    checkinRateLimiter = createRateLimiter({ limit: 30, windowMs: 60 * 1000 }),
  } = options;
  assertTokenSecret(tokenSecret);
  assertTicketTokenSecret(ticketTokenSecret);
  if (tokenSecret === ticketTokenSecret) {
    throw new TypeError('TICKET_TOKEN_SECRET must be different from JWT_SECRET.');
  }
  const repository = suppliedRepository ?? createSqliteRepository();
  const eventService = createEventService(repository);
  const seatService = createSeatService(repository);
  const waitlistService = createWaitlistService(repository, {
    clock,
    bookingHoldMs,
    offerDurationMs,
  });
  const bookingService = createBookingService(repository, paymentGateway, {
    clock,
    bookingHoldMs,
    seatService,
    waitlistService,
  });
  const authService = createAuthService(repository, { secret: tokenSecret });
  const checkinService = createCheckinService(repository, {
    secret: ticketTokenSecret,
    clock,
  });
  const router = registerAuthRoutes(createRouter(), {
    authService,
    tokenSecret,
    loginRateLimiter,
  });
  registerApiRoutes(router, {
    eventService,
    bookingService,
    waitlistService,
    checkinService,
    tokenSecret,
    checkinRateLimiter,
  });
  const app = createApp({ router });
  app.runMaintenance = () => runMaintenance({
    repository,
    seatService,
    waitlistService,
    clock,
  });
  return app;
}

export function startServer({ port = config.port, app = createServerApp() } = {}) {
  const server = createServer(app);
  if (typeof app.runMaintenance === 'function') {
    const timer = setInterval(() => {
      app.runMaintenance().catch((error) => {
        console.error('Scheduled maintenance failed.', error);
      });
    }, MAINTENANCE_INTERVAL_MS);
    timer.unref();
    server.once('close', () => clearInterval(timer));
  }
  server.listen(port, () => {
    console.log(`Event Ticketing server listening on port ${server.address().port}.`);
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startServer();
}
