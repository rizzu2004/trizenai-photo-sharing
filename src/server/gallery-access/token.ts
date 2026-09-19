import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

/** How long a customer stays signed in to a gallery after entering the PIN. */
export const ACCESS_TOKEN_TTL_SECONDS = 12 * 60 * 60;

const TOKEN_VERSION = "v1";
const MAX_TOKEN_LENGTH = 512;

const claimsSchema = z.object({
  /** Gallery id. */
  g: z.string().min(1).max(64),
  /** The gallery's pinVersion when the PIN was entered. */
  v: z.number().int().min(0),
  /** Expiry, in seconds since the epoch. */
  exp: z.number().int().positive(),
});

export type GalleryAccessClaims = {
  galleryId: string;
  pinVersion: number;
  expiresAt: number;
};

const sign = (key: Buffer, data: string) =>
  createHmac("sha256", key).update(data).digest();

/**
 * A customer's proof of having entered a gallery's PIN:
 * `v1.<claims>.<HMAC-SHA256>`. It holds no secret, only what is needed to
 * check it later. Changing the PIN bumps `pinVersion`, which makes every
 * token issued before stop matching.
 */
export function createAccessToken(
  key: Buffer,
  claims: { galleryId: string; pinVersion: number },
  nowSeconds: number,
): string {
  const payload = Buffer.from(
    JSON.stringify({
      g: claims.galleryId,
      v: claims.pinVersion,
      exp: nowSeconds + ACCESS_TOKEN_TTL_SECONDS,
    }),
  ).toString("base64url");
  const body = `${TOKEN_VERSION}.${payload}`;
  return `${body}.${sign(key, body).toString("base64url")}`;
}

/**
 * The token's claims if its signature is valid and it has not expired,
 * otherwise null. Callers must still compare the claims with the gallery
 * (id, pinVersion, published status) on every request.
 */
export function readAccessToken(
  key: Buffer,
  token: string | undefined | null,
  nowSeconds: number,
): GalleryAccessClaims | null {
  if (!token || token.length > MAX_TOKEN_LENGTH) return null;

  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== TOKEN_VERSION) return null;
  const [version, payload, signature] = parts as [string, string, string];

  const expected = sign(key, `${version}.${payload}`);
  const given = Buffer.from(signature, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return null;
  }

  let json: unknown;
  try {
    json = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  const claims = claimsSchema.safeParse(json);
  if (!claims.success || claims.data.exp <= nowSeconds) return null;

  return {
    galleryId: claims.data.g,
    pinVersion: claims.data.v,
    expiresAt: claims.data.exp,
  };
}
