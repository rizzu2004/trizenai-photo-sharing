import { describe, expect, it } from "vitest";
import { photoStorageKey } from "@/server/storage/keys";

describe("photoStorageKey", () => {
  it("builds a key scoped to the event", () => {
    expect(photoStorageKey("evt_123", "photo-abc")).toBe(
      "events/evt_123/photos/photo-abc",
    );
  });

  it.each([
    ["../other-event", "p1"],
    ["evt", "../../secrets"],
    ["evt/child", "p1"],
    ["", "p1"],
    ["evt", "a".repeat(65)],
    ["evt", "photo.jpg"],
  ])("refuses unsafe segments (%s, %s)", (eventId, photoId) => {
    expect(() => photoStorageKey(eventId, photoId)).toThrow(/invalid/);
  });
});
