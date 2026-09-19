import { describe, expect, it } from "vitest";
import {
  gallerySlugSchema,
  galleryTitleSchema,
  isWeakPin,
  MAX_SELECTION_BATCH,
  newPinSchema,
  photoSelectionSchema,
  pinSchema,
  setGalleryPinSchema,
  unlockGallerySchema,
} from "@/lib/validation/gallery";

describe("pinSchema", () => {
  it("accepts exactly six digits", () => {
    expect(pinSchema.safeParse("482917").success).toBe(true);
    expect(pinSchema.safeParse("000123").success).toBe(true);
  });

  it.each([
    "",
    "12345",
    "1234567",
    "12a456",
    " 482917",
    "482 917",
    "４８２９１７",
  ])("rejects %j", (value) => {
    expect(pinSchema.safeParse(value).success).toBe(false);
  });

  it("rejects non-strings", () => {
    expect(pinSchema.safeParse(482917).success).toBe(false);
    expect(pinSchema.safeParse(null).success).toBe(false);
  });
});

describe("isWeakPin / newPinSchema", () => {
  it.each([
    "000000",
    "111111",
    "999999",
    "012345",
    "123456",
    "456789",
    "987654",
    "543210",
  ])("flags %s as weak", (pin) => {
    expect(isWeakPin(pin)).toBe(true);
    expect(newPinSchema.safeParse(pin).success).toBe(false);
  });

  it.each(["482917", "112233", "135790", "901234", "000001"])(
    "allows %s",
    (pin) => {
      expect(isWeakPin(pin)).toBe(false);
      expect(newPinSchema.safeParse(pin).success).toBe(true);
    },
  );

  it("does not apply the weak-PIN rule when a customer enters a PIN", () => {
    expect(
      unlockGallerySchema.safeParse({ slug: "a".repeat(22), pin: "123456" })
        .success,
    ).toBe(true);
  });
});

describe("gallerySlugSchema", () => {
  it("accepts server-generated slugs", () => {
    expect(gallerySlugSchema.safeParse("Xq3_-9aZbC0dEfGhIjKlMn").success).toBe(
      true,
    );
  });

  it.each([
    "",
    "short",
    "../../etc/passwd",
    "a".repeat(65),
    "has space in it 1234",
    "abc123%2F..%2Fxyz",
  ])("rejects %j", (value) => {
    expect(gallerySlugSchema.safeParse(value).success).toBe(false);
  });
});

describe("photoSelectionSchema", () => {
  const base = { eventId: "event1", selected: true };

  it("accepts a batch of ids", () => {
    expect(
      photoSelectionSchema.safeParse({ ...base, photoIds: ["a", "b"] }).success,
    ).toBe(true);
  });

  it("rejects empty, oversized, duplicated and malformed batches", () => {
    const tooMany = Array.from(
      { length: MAX_SELECTION_BATCH + 1 },
      (_, i) => `p${i}`,
    );
    for (const photoIds of [[], tooMany, ["a", "a"], ["../x"]]) {
      expect(
        photoSelectionSchema.safeParse({ ...base, photoIds }).success,
      ).toBe(false);
    }
  });

  it("requires an explicit boolean", () => {
    expect(
      photoSelectionSchema.safeParse({
        eventId: "e",
        photoIds: ["a"],
        selected: "true",
      }).success,
    ).toBe(false);
  });
});

describe("setGalleryPinSchema and galleryTitleSchema", () => {
  it("makes the PIN optional so the server can generate one", () => {
    expect(setGalleryPinSchema.parse({ eventId: "e1" })).toEqual({
      eventId: "e1",
    });
    expect(
      setGalleryPinSchema.safeParse({ eventId: "e1", pin: "111111" }).success,
    ).toBe(false);
  });

  it("trims titles and enforces length", () => {
    expect(
      galleryTitleSchema.parse({ eventId: "e1", title: "  Highlights  " })
        .title,
    ).toBe("Highlights");
    expect(
      galleryTitleSchema.safeParse({ eventId: "e1", title: "x" }).success,
    ).toBe(false);
    expect(
      galleryTitleSchema.safeParse({ eventId: "e1", title: "x".repeat(121) })
        .success,
    ).toBe(false);
  });
});
