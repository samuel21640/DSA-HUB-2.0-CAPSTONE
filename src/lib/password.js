import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback);
const KEY_LENGTH = 64;
const COST = 16384;
const BLOCK_SIZE = 8;
const PARALLELIZATION = 1;
const SALT_LENGTH = 16;

async function derive(password, salt, cost = COST, blockSize = BLOCK_SIZE, parallelization = PARALLELIZATION) {
  return scrypt(password, salt, KEY_LENGTH, {
    N: cost,
    r: blockSize,
    p: parallelization,
    maxmem: 64 * 1024 * 1024,
  });
}

export async function hashPassword(password) {
  if (typeof password !== 'string') {
    throw new TypeError('Password must be a string.');
  }
  const salt = randomBytes(SALT_LENGTH);
  const key = await derive(password, salt);
  return [
    'scrypt',
    COST,
    BLOCK_SIZE,
    PARALLELIZATION,
    salt.toString('base64url'),
    key.toString('base64url'),
  ].join('$');
}

export async function verifyPassword(password, encodedHash) {
  if (typeof password !== 'string' || typeof encodedHash !== 'string') {
    return false;
  }

  const [algorithm, costText, blockSizeText, parallelizationText, saltText, keyText, extra] =
    encodedHash.split('$');
  if (algorithm !== 'scrypt' || extra !== undefined
    || !/^\d+$/.test(costText ?? '')
    || !/^\d+$/.test(blockSizeText ?? '')
    || !/^\d+$/.test(parallelizationText ?? '')
    || !/^[A-Za-z0-9_-]+$/.test(saltText ?? '')
    || !/^[A-Za-z0-9_-]+$/.test(keyText ?? '')) {
    return false;
  }

  const cost = Number(costText);
  const blockSize = Number(blockSizeText);
  const parallelization = Number(parallelizationText);
  const salt = Buffer.from(saltText, 'base64url');
  const expected = Buffer.from(keyText, 'base64url');
  if (!Number.isSafeInteger(cost) || cost < 2 || cost > 65536
    || (cost & (cost - 1)) !== 0
    || !Number.isSafeInteger(blockSize) || blockSize < 1 || blockSize > 32
    || !Number.isSafeInteger(parallelization) || parallelization < 1 || parallelization > 16
    || salt.length < 8 || salt.length > 64 || expected.length !== KEY_LENGTH) {
    return false;
  }

  try {
    const actual = await derive(password, salt, cost, blockSize, parallelization);
    return timingSafeEqual(actual, expected);
  } catch (error) {
    if (error.code === 'ERR_CRYPTO_INVALID_SCRYPT_PARAMS') {
      return false;
    }
    throw error;
  }
}
