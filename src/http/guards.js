import { DomainError } from '../domain/errors.js';
import { verifyToken } from '../lib/token.js';

export function requireUser(request, { secret = process.env.JWT_SECRET } = {}) {
  const authorization = request.headers.authorization;
  const match = typeof authorization === 'string'
    ? /^Bearer ([^\s]+)$/i.exec(authorization)
    : null;
  if (!match) {
    throw new DomainError('A valid bearer token is required.', 'UNAUTHENTICATED');
  }
  return verifyToken(match[1], { secret });
}

export function requireRole(request, roles, options = {}) {
  const user = requireUser(request, options);
  const allowedRoles = Array.isArray(roles) ? roles : [roles];
  if (!allowedRoles.includes(user.role)) {
    throw new DomainError('This account does not have permission to perform this action.', 'FORBIDDEN');
  }
  return user;
}
