import { describe, expect, it } from "vitest";
import {
  clientFingerprint,
  clientIpFromHeaders,
  normalizeIp,
} from "@/server/client-address";
import { deriveSubkey } from "@/server/secrets";

const withForwardedFor = (value?: string) =>
  new Headers(value === undefined ? {} : { "x-forwarded-for": value });

describe("clientIpFromHeaders", () => {
  it("uses a single platform-provided address", () => {
    expect(clientIpFromHeaders(withForwardedFor("203.0.113.7"))).toBe(
      "203.0.113.7",
    );
    expect(clientIpFromHeaders(withForwardedFor(" 203.0.113.7 "))).toBe(
      "203.0.113.7",
    );
  });

  it("does not trust proxy chains, junk or a missing header", () => {
    expect(
      clientIpFromHeaders(withForwardedFor("198.51.100.1, 203.0.113.7")),
    ).toBeNull();
    expect(clientIpFromHeaders(withForwardedFor("not-an-ip"))).toBeNull();
    expect(clientIpFromHeaders(withForwardedFor(""))).toBeNull();
    expect(clientIpFromHeaders(withForwardedFor())).toBeNull();
  });
});

describe("normalizeIp", () => {
  it("keeps IPv4 as is", () => {
    expect(normalizeIp("192.0.2.1")).toBe("192.0.2.1");
  });

  it("maps IPv4-mapped IPv6 back to IPv4", () => {
    expect(normalizeIp("::ffff:192.0.2.1")).toBe("192.0.2.1");
    expect(normalizeIp("::ffff:c000:201")).toBe("192.0.2.1");
  });

  it("groups IPv6 addresses by /64, however they are written", () => {
    const expected = "2001:db8:85a3:1::/64";
    expect(normalizeIp("2001:db8:85a3:1::1")).toBe(expected);
    expect(normalizeIp("2001:0DB8:85A3:0001:ffff:ffff:ffff:ffff")).toBe(
      expected,
    );
    expect(normalizeIp("2001:db8:85a3:1:0:0:0:2")).toBe(expected);
    expect(normalizeIp("fe80::1%eth0")).toBe("fe80:0:0:0::/64");
    expect(normalizeIp("::1")).toBe("0:0:0:0::/64");
  });

  it("rejects anything that is not an address", () => {
    for (const value of [
      "",
      "localhost",
      "300.1.1.1",
      "1:2:3",
      "::ffff:999.1.1.1",
    ]) {
      expect(normalizeIp(value)).toBeNull();
    }
  });
});

describe("clientFingerprint", () => {
  const key = deriveSubkey(
    "unit-test-master-secret-0123456789abcdef",
    "client-address",
  );

  it("is stable per address and never reveals it", () => {
    const fingerprint = clientFingerprint(key, "203.0.113.7");
    expect(fingerprint).toBe(clientFingerprint(key, "203.0.113.7"));
    expect(fingerprint).not.toContain("203");
    expect(fingerprint).toMatch(/^[\w-]{22}$/);
    expect(clientFingerprint(key, "203.0.113.8")).not.toBe(fingerprint);
  });

  it("puts unknown addresses in one shared bucket", () => {
    expect(clientFingerprint(key, null)).toBe("unknown");
  });
});
