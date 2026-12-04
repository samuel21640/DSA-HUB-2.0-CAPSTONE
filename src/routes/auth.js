import { requireUser } from '../http/guards.js';
import { createRateLimiter, rateLimitResponse } from '../lib/rateLimit.js';

export function registerAuthRoutes(router, {
  authService,
  tokenSecret = process.env.JWT_SECRET,
  loginRateLimiter = createRateLimiter({ limit: 10, windowMs: 15 * 60 * 1000 }),
}) {
  router.post('/api/auth/signup', async ({ body }) => ({
    statusCode: 201,
    body: await authService.signup(body),
  }));
  router.post('/api/auth/login', async ({ body, request }) => {
    const limited = rateLimitResponse(request, loginRateLimiter);
    if (limited) {
      return limited;
    }
    return { body: await authService.login(body) };
  });
  router.get('/api/auth/me', async ({ request }) => ({
    body: await authService.getCurrentUser(
      requireUser(request, { secret: tokenSecret }).sub,
    ),
  }));
  return router;
}
