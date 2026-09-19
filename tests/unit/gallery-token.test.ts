import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  ACCESS_TOKEN_TTL_SECONDS,
  createAccessToken,
  readAccessToken,
} from "@/server/gallery-access/token";
import { deriveSubkey } from "@/server/secrets";

const secret = "unit-test-master-secret-0123456789abcdef";
const key = deriveSubkey(secret, "gallery-access-token");
const now = 1_800_000_000;
const claims = { galleryId: "gallery123", pinVersion: 3 };

const b64 = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

describe("gallery access tokens", () => {
  it("round-trips the gallery id, PIN version and expiry", () => {
    const token = createAccessToken(key, claims, now);
    expect(readAccessToken(key, token, now)).toEqual({
      galleryId: "gallery123",
      pinVersion: 3,
      expiresAt: now + ACCESS_TOKEN_TTL_SECONDS,
    });
  });

  it("contains no secret: only the claims and a signature", () => {
    const token = createAccessToken(key, claims, now);
    expect(token).not.toContain(secret);
    expect(token.split(".")).toHaveLength(3);
  });

  it("expires after the TTL", () => {
    const token = createAccessToken(key, claims, now);
    expect(
      readAccessToken(key, token, now + ACCESS_TOKEN_TTL_SECONDS - 1),
    ).not.toBeNull();
    expect(
      readAccessToken(key, token, now + ACCESS_TOKEN_TTL_SECONDS),
    ).toBeNull();
  });

  it("rejects tampered claims (e.g. another gallery or a newer PIN version)", () => {
    const token = createAccessToken(key, claims, now);
    const [version, , signature] = token.split(".");

    for (const forged of [
      { g: "someOtherGallery", v: 3, exp: now + 60 },
      { g: "gallery123", v: 4, exp: now + 60 },
      { g: "gallery123", v: 3, exp: now + 10 * ACCESS_TOKEN_TTL_SECONDS },
    ]) {
      expect(
        readAccessToken(key, `${version}.${b64(forged)}.${signature}`, now),
      ).toBeNull();
    }
  });

  it("rejects a token signed with another key", () => {
    const otherKey = deriveSubkey(
      "a-different-master-secret-000000000000",
      "gallery-access-token",
    );
    expect(
      readAccessToken(key, createAccessToken(otherKey, claims, now), now),
    ).toBeNull();
  });

  it("rejects malformed tokens without throwing", () => {
    const valid = createAccessToken(key, claims, now);
    const [, payload, signature] = valid.split(".");
    for (const token of [
      undefined,
      null,
      "",
      "garbage",
      "v1.onlytwo",
      `v2.${payload}.${signature}`,
      `v1.${payload}.${signature}.extra`,
      `v1.${payload}.`,
      "x".repeat(600),
      `${valid}x`,
    ]) {
      expect(readAccessToken(key, token, now)).toBeNull();
    }
  });

  it("rejects well-signed but invalid claims", () => {
    // Sign arbitrary payloads the way createAccessToken does, to prove the
    // claims are validated even when the signature is correct.
    const signed = (value: unknown) => {
      const body = `v1.${b64(value)}`;
      return `${body}.${createHmac("sha256", key).update(body).digest("base64url")}`;
    };
    expect(
      readAccessToken(
        key,
        signed({ g: "gallery123", v: 3, exp: now + 60 }),
        now,
      ),
    ).not.toBeNull();
    for (const bad of [
      { g: "gallery123", v: -1, exp: now + 60 },
      { g: "", v: 1, exp: now + 60 },
      { g: "gallery123", v: "3", exp: now + 60 },
      { g: "gallery123", v: 3 },
      "not an object",
    ]) {
      expect(readAccessToken(key, signed(bad), now)).toBeNull();
    }
  });
});

describe("deriveSubkey", () => {
  it("derives independent 256-bit keys per purpose", () => {
    const tokenKey = deriveSubkey(secret, "gallery-access-token");
    const addressKey = deriveSubkey(secret, "client-address");
    expect(tokenKey).toHaveLength(32);
    expect(tokenKey.equals(addressKey)).toBe(false);
    expect(tokenKey.equals(deriveSubkey(secret, "gallery-access-token"))).toBe(
      true,
    );
    expect(tokenKey.toString("utf8")).not.toContain(secret);
  });
});
