import { describe, expect, it } from "vitest";
import {
  completeUploadsSchema,
  createUploadBatchSchema,
  inferContentType,
  MAX_FILES_PER_BATCH,
  MAX_UPLOAD_BYTES,
  sanitizeFilename,
  uploadFileSchema,
} from "@/lib/validation/upload";

const validFile = {
  filename: "IMG_0001.jpg",
  contentType: "image/jpeg",
  size: 2_000_000,
};

describe("uploadFileSchema", () => {
  it("accepts a valid photo", () => {
    expect(uploadFileSchema.parse(validFile)).toEqual(validFile);
  });

  it("enforces the 20 MB limit exactly", () => {
    expect(
      uploadFileSchema.safeParse({ ...validFile, size: MAX_UPLOAD_BYTES })
        .success,
    ).toBe(true);
    expect(
      uploadFileSchema.safeParse({ ...validFile, size: MAX_UPLOAD_BYTES + 1 })
        .success,
    ).toBe(false);
  });

  it.each([0, -1, 1.5, Number.NaN])("rejects the size %s", (size) => {
    expect(uploadFileSchema.safeParse({ ...validFile, size }).success).toBe(
      false,
    );
  });

  it.each([
    "image/gif",
    "image/svg+xml",
    "text/html",
    "application/pdf",
    "",
    "IMAGE/JPEG",
  ])("rejects the content type %j", (contentType) => {
    expect(
      uploadFileSchema.safeParse({ ...validFile, contentType }).success,
    ).toBe(false);
  });

  it("sanitizes the filename", () => {
    expect(
      uploadFileSchema.parse({
        ...validFile,
        filename: "C:\\fakepath\\holiday.jpg",
      }).filename,
    ).toBe("holiday.jpg");
  });
});

describe("createUploadBatchSchema", () => {
  it("rejects an empty batch", () => {
    expect(createUploadBatchSchema.safeParse({ files: [] }).success).toBe(
      false,
    );
  });

  it(`allows at most ${MAX_FILES_PER_BATCH} files per batch`, () => {
    const files = (count: number) =>
      Array.from({ length: count }, () => validFile);
    expect(
      createUploadBatchSchema.safeParse({ files: files(MAX_FILES_PER_BATCH) })
        .success,
    ).toBe(true);
    expect(
      createUploadBatchSchema.safeParse({
        files: files(MAX_FILES_PER_BATCH + 1),
      }).success,
    ).toBe(false);
  });

  it("rejects the whole batch if any file is invalid", () => {
    const files = [validFile, { ...validFile, contentType: "image/gif" }];
    expect(createUploadBatchSchema.safeParse({ files }).success).toBe(false);
  });
});

describe("completeUploadsSchema", () => {
  it("rejects duplicate and malformed ids", () => {
    expect(
      completeUploadsSchema.safeParse({ photoIds: ["a", "a"] }).success,
    ).toBe(false);
    expect(
      completeUploadsSchema.safeParse({ photoIds: ["../x"] }).success,
    ).toBe(false);
    expect(completeUploadsSchema.safeParse({ photoIds: [] }).success).toBe(
      false,
    );
  });

  it(`allows at most ${MAX_FILES_PER_BATCH} ids`, () => {
    const ids = Array.from(
      { length: MAX_FILES_PER_BATCH + 1 },
      (_, i) => `photo${i}`,
    );
    expect(completeUploadsSchema.safeParse({ photoIds: ids }).success).toBe(
      false,
    );
  });
});

describe("sanitizeFilename", () => {
  it.each([
    ["../../etc/passwd", "passwd"],
    ["folder/sub/photo.png", "photo.png"],
    ["bad\u0000name\u0007.jpg", "badname.jpg"],
    ["  spaced    out .jpg ", "spaced out .jpg"],
    ["", "photo"],
    ["/", "photo"],
  ])("sanitizeFilename(%j) = %j", (input, expected) => {
    expect(sanitizeFilename(input)).toBe(expected);
  });

  it("bounds the length", () => {
    expect(sanitizeFilename(`${"a".repeat(400)}.jpg`)).toHaveLength(255);
  });
});

describe("inferContentType", () => {
  it.each([
    [{ name: "a.jpg", type: "image/jpeg" }, "image/jpeg"],
    [{ name: "a.PNG", type: "" }, "image/png"],
    [{ name: "a.webp", type: "" }, "image/webp"],
    [{ name: "a.gif", type: "image/gif" }, null],
    [{ name: "a.jpg", type: "text/plain" }, null],
    [{ name: "noextension", type: "" }, null],
  ])("inferContentType(%j) = %s", (file, expected) => {
    expect(inferContentType(file)).toBe(expected);
  });
});
