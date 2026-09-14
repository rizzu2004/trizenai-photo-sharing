import { describe, expect, it } from "vitest";
import {
  bytesMatchContentType,
  detectImageType,
  SIGNATURE_BYTES_NEEDED,
} from "@/lib/file-signature";

const jpeg = Uint8Array.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
]);
const png = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const webp = Uint8Array.from([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
]);
const textFile = new TextEncoder().encode(
  "<!doctype html><script>alert(1)</script>",
);

describe("detectImageType", () => {
  it.each([
    ["JPEG", jpeg, "image/jpeg"],
    ["PNG", png, "image/png"],
    ["WebP", webp, "image/webp"],
  ])("recognises %s", (_, bytes, type) => {
    expect(detectImageType(bytes)).toBe(type);
  });

  it("rejects non-image content", () => {
    expect(detectImageType(textFile)).toBeNull();
  });

  it("rejects a RIFF container that is not WebP (e.g. WAV)", () => {
    const wav = Uint8Array.from([...webp.slice(0, 8), 0x57, 0x41, 0x56, 0x45]);
    expect(detectImageType(wav)).toBeNull();
  });

  it("rejects empty and truncated input", () => {
    expect(detectImageType(new Uint8Array())).toBeNull();
    expect(detectImageType(png.slice(0, 4))).toBeNull();
    expect(detectImageType(webp.slice(0, 10))).toBeNull();
  });

  it("needs no more than SIGNATURE_BYTES_NEEDED bytes", () => {
    expect(detectImageType(webp.slice(0, SIGNATURE_BYTES_NEEDED))).toBe(
      "image/webp",
    );
  });
});

describe("bytesMatchContentType", () => {
  it("accepts bytes that match the declared type", () => {
    expect(bytesMatchContentType(png, "image/png")).toBe(true);
  });

  it("rejects a real image declared as a different type", () => {
    expect(bytesMatchContentType(png, "image/jpeg")).toBe(false);
  });

  it("rejects spoofed content declared as an image", () => {
    expect(bytesMatchContentType(textFile, "image/jpeg")).toBe(false);
  });
});
