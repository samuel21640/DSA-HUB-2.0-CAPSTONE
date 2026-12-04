const TOKEN_KEY = 'gather.authToken';

export function getToken() {
  return globalThis.localStorage?.getItem(TOKEN_KEY) ?? null;
}

export function setToken(token) {
  if (typeof token !== 'string' || token.length === 0) {
    throw new TypeError('A non-empty session token is required.');
  }
  globalThis.localStorage?.setItem(TOKEN_KEY, token);
}

export function clearSession() {
  globalThis.localStorage?.removeItem(TOKEN_KEY);
}
