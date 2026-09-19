import "server-only";
import { randomBytes, randomInt, scrypt, timingSafeEqual } from "node:crypto";
import { isWeakPin, PIN_LENGTH } from "@/lib/validation/gallery";

// scrypt parameters are stored with each hash, so they can be raised later
// without breaking PINs that were set before.
const SCRYPT_N = 2 ** 15;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_BYTES = 32;
const SALT_BYTES = 16;
const HASH_PREFIX = "scrypt";

function deriveKey(
  pin: string,
  salt: Buffer,
  params: { N: number; r: number; p: number },
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      pin,
      salt,
      KEY_BYTES,
      { ...params, maxmem: 256 * params.N * params.r },
      (error, key) => (error ? reject(error) : resolve(key)),
    );
  });
}

/** A uniformly random 6-digit PIN that is not trivially guessable. */
export function generatePin(): string {
  for (;;) {
    const pin = randomInt(0, 10 ** PIN_LENGTH)
      .toString()
      .padStart(PIN_LENGTH, "0");
    if (!isWeakPin(pin)) return pin;
  }
}

/**
 * Salted scrypt hash of a PIN: `scrypt$N$r$p$salt$key`. The PIN itself is
 * never stored.
 */
export async function hashPin(pin: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const key = await deriveKey(pin, salt, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
  return [
    HASH_PREFIX,
    SCRYPT_N,
    SCRYPT_R,
    SCRYPT_P,
    salt.toString("base64url"),
    key.toString("base64url"),
  ].join("$");
}

/**
 * Checks a PIN against a stored hash in constant time. A malformed hash, or
 * one with parameters outside the supported range (which could make
 * verification needlessly expensive), never matches.
 */
export async function verifyPin(
  pin: string,
  storedHash: string,
): Promise<boolean> {
  const parts = storedHash.split("$");
  if (parts.length !== 6 || parts[0] !== HASH_PREFIX) return false;

  const [N, r, p] = parts.slice(1, 4).map(Number);
  const supported =
    Number.isInteger(N) &&
    N! >= 2 ** 14 &&
    N! <= 2 ** 16 &&
    (N! & (N! - 1)) === 0 &&
    r === SCRYPT_R &&
    p === SCRYPT_P;
  if (!supported) return false;

  const salt = Buffer.from(parts[4]!, "base64url");
  const expected = Buffer.from(parts[5]!, "base64url");
  if (salt.length !== SALT_BYTES || expected.length !== KEY_BYTES) return false;

  const actual = await deriveKey(pin, salt, { N: N!, r: r!, p: p! });
  return timingSafeEqual(actual, expected);
}
