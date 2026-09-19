import { describe, expect, it } from "vitest";
import { isWeakPin } from "@/lib/validation/gallery";
import { generatePin, hashPin, verifyPin } from "@/server/gallery-access/pin";

describe("generatePin", () => {
  it("produces six digits that are never trivially guessable", () => {
    const pins = Array.from({ length: 500 }, generatePin);
    for (const pin of pins) {
      expect(pin).toMatch(/^\d{6}$/);
      expect(isWeakPin(pin)).toBe(false);
    }
    // Random, not a fixed or low-entropy sequence.
    expect(new Set(pins).size).toBeGreaterThan(490);
  });
});

describe("hashPin / verifyPin", () => {
  it("stores only a salted hash and verifies the right PIN", async () => {
    const hash = await hashPin("482917");

    expect(hash).not.toContain("482917");
    expect(hash).toMatch(/^scrypt\$\d+\$\d+\$\d+\$[\w-]+\$[\w-]+$/);
    expect(await verifyPin("482917", hash)).toBe(true);
    expect(await verifyPin("482918", hash)).toBe(false);
    expect(await verifyPin("", hash)).toBe(false);
  });

  it("uses a new salt every time", async () => {
    const [first, second] = await Promise.all([
      hashPin("482917"),
      hashPin("482917"),
    ]);
    expect(first).not.toBe(second);
    expect(await verifyPin("482917", second)).toBe(true);
  });

  it("never matches a malformed or tampered hash", async () => {
    const hash = await hashPin("482917");
    const parts = hash.split("$");
    const withParts = (index: number, value: string) =>
      parts.map((part, i) => (i === index ? value : part)).join("$");

    for (const stored of [
      "",
      "482917",
      "bcrypt$1$2$3$4$5",
      parts.slice(0, 5).join("$"),
      withParts(1, String(2 ** 24)), // absurd cost: refused, not computed
      withParts(1, "12345"), // not a power of two
      withParts(2, "1"),
      withParts(4, "c2hvcnQ"), // salt of the wrong length
      withParts(5, parts[5]!.slice(0, -2)), // truncated key
    ]) {
      expect(await verifyPin("482917", stored)).toBe(false);
    }
  });
});
