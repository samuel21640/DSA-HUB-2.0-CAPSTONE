import { randomUUID } from 'node:crypto';
import { DomainError } from '../domain/errors.js';
import { newId } from '../domain/ids.js';
import { hashPassword, verifyPassword } from '../lib/password.js';
import { assertTokenSecret, signToken } from '../lib/token.js';

const ROLES = new Set(['attendee', 'organizer', 'staff']);
const DUMMY_PASSWORD_HASH = hashPassword(randomUUID());

function validateCredentials(email, password) {
  if (typeof email !== 'string' || email.trim().length === 0
    || typeof password !== 'string') {
    throw new DomainError('Email and password are required.', 'VALIDATION');
  }
  const normalizedEmail = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    throw new DomainError('Email must be a valid email address.', 'VALIDATION');
  }
  return { email: normalizedEmail, password };
}

function userView(user) {
  return { id: user.id, email: user.email, role: user.role };
}

function invalidCredentials() {
  return new DomainError('Email or password is incorrect.', 'INVALID_CREDENTIALS');
}

export function createAuthService(repository, { secret = process.env.JWT_SECRET } = {}) {
  assertTokenSecret(secret);
  return {
    async signup(input) {
      if (input === null || typeof input !== 'object' || Array.isArray(input)) {
        throw new DomainError('Signup details must be an object.', 'VALIDATION');
      }
      const { email, password } = validateCredentials(input.email, input.password);
      if (password.length < 8) {
        throw new DomainError('Password must be at least 8 characters long.', 'VALIDATION');
      }
      const role = input.role ?? 'attendee';
      if (typeof role !== 'string' || !ROLES.has(role)) {
        throw new DomainError('Role must be attendee, organizer, or staff.', 'VALIDATION');
      }
      if (await repository.getUserByEmail(email)) {
        throw new DomainError('An account with this email already exists.', 'EMAIL_TAKEN');
      }

      const user = {
        id: newId(),
        email,
        name: email,
        role,
        passwordHash: await hashPassword(password),
      };
      if (!await repository.createUser(user)) {
        throw new DomainError('An account with this email already exists.', 'EMAIL_TAKEN');
      }
      return {
        user: userView(user),
        token: signToken({ sub: user.id, email: user.email, role: user.role }, { secret }),
      };
    },

    async login(input) {
      if (input === null || typeof input !== 'object' || Array.isArray(input)) {
        throw invalidCredentials();
      }
      const { email, password } = validateCredentials(input.email, input.password);
      const user = await repository.getUserByEmail(email);
      if (!user) {
        await verifyPassword(password, await DUMMY_PASSWORD_HASH);
        throw invalidCredentials();
      }
      if (!await verifyPassword(password, user.passwordHash)) {
        throw invalidCredentials();
      }
      return {
        user: userView(user),
        token: signToken({ sub: user.id, email: user.email, role: user.role }, { secret }),
      };
    },

    async getCurrentUser(userId) {
      const user = await repository.getUserById(userId);
      if (!user) {
        throw new DomainError('The authenticated account no longer exists.', 'UNAUTHENTICATED');
      }
      return userView(user);
    },
  };
}
