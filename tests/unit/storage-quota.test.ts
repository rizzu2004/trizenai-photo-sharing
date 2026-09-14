import { describe, expect, it } from "vitest";
import { MAX_FILES_PER_BATCH, MAX_UPLOAD_BYTES } from "@/lib/validation/upload";
import { ConflictError } from "@/server/errors";
import { canDeletePhoto } from "@/server/services/photos";
import {
  assertQuotaAllows,
  MAX_PENDING_UPLOADS_PER_USER,
  MAX_PHOTOS_PER_EVENT,
  remainingBudgetBytes,
  STORAGE_BUDGET_BYTES,
} from "@/server/services/storage-quota";

const empty = { reservedBytes: 0, eventPhotos: 0, pendingForUser: 0 };

describe("storage safeguards", () => {
  it("keeps the internal ceiling at or below 5 GB", () => {
    expect(STORAGE_BUDGET_BYTES).toBeLessThanOrEqual(5_000_000_000);
  });

  it("bounds a single batch to 50 files of at most 20 MB", () => {
    expect(MAX_FILES_PER_BATCH).toBe(50);
    expect(MAX_UPLOAD_BYTES).toBe(20 * 1024 * 1024);
    expect(MAX_FILES_PER_BATCH * MAX_UPLOAD_BYTES).toBeLessThan(
      STORAGE_BUDGET_BYTES,
    );
  });

  it("allows a batch that exactly fills the budget", () => {
    expect(() =>
      assertQuotaAllows(
        { ...empty, reservedBytes: STORAGE_BUDGET_BYTES - 100 },
        { totalBytes: 100, fileCount: 1 },
      ),
    ).not.toThrow();
  });

  it("refuses a batch that would exceed the budget by a single byte", () => {
    expect(() =>
      assertQuotaAllows(
        { ...empty, reservedBytes: STORAGE_BUDGET_BYTES - 100 },
        { totalBytes: 101, fileCount: 1 },
      ),
    ).toThrow(ConflictError);
  });

  it("refuses when already over budget, whatever the batch size", () => {
    expect(() =>
      assertQuotaAllows(
        { ...empty, reservedBytes: STORAGE_BUDGET_BYTES + 1 },
        { totalBytes: 1, fileCount: 1 },
      ),
    ).toThrow(ConflictError);
  });

  it("caps photos per event and unfinished uploads per user", () => {
    expect(() =>
      assertQuotaAllows(
        { ...empty, eventPhotos: MAX_PHOTOS_PER_EVENT },
        { totalBytes: 1, fileCount: 1 },
      ),
    ).toThrow(ConflictError);
    expect(() =>
      assertQuotaAllows(
        { ...empty, pendingForUser: MAX_PENDING_UPLOADS_PER_USER },
        { totalBytes: 1, fileCount: 1 },
      ),
    ).toThrow(ConflictError);
  });

  it("reports the remaining budget, never negative", () => {
    expect(remainingBudgetBytes(0)).toBe(STORAGE_BUDGET_BYTES);
    expect(remainingBudgetBytes(STORAGE_BUDGET_BYTES + 5)).toBe(0);
  });
});

describe("canDeletePhoto", () => {
  const member = { id: "m1", role: "TEAM_MEMBER" as const };
  const admin = { id: "a1", role: "ADMIN" as const };

  it("lets the owner delete anything", () => {
    expect(
      canDeletePhoto(admin, "OWNER", {
        uploadedById: "m1",
        selectedForGallery: true,
      }),
    ).toBe(true);
  });

  it("lets a member delete only their own, unselected photos", () => {
    expect(
      canDeletePhoto(member, "MEMBER", {
        uploadedById: "m1",
        selectedForGallery: false,
      }),
    ).toBe(true);
    expect(
      canDeletePhoto(member, "MEMBER", {
        uploadedById: "m1",
        selectedForGallery: true,
      }),
    ).toBe(false);
    expect(
      canDeletePhoto(member, "MEMBER", {
        uploadedById: "m2",
        selectedForGallery: false,
      }),
    ).toBe(false);
  });
});
