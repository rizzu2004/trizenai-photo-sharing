import "server-only";
import { env } from "@/env";
import { ConflictError } from "@/server/errors";

/**
 * Deliberate internal ceiling, well below the provider's free allowance:
 * the app refuses to reserve more than this in total, so a runaway or
 * malicious uploader cannot turn into a storage bill. Every photo row
 * reserves its declared size until the row is deleted, and objects are
 * always removed before their row, so this can only over-estimate what is
 * actually stored.
 */
export const STORAGE_BUDGET_BYTES =
  env.storageDriver === "supabase" ? 900_000_000 : 5_000_000_000;

/** Bounds the number of objects a single event can create. */
export const MAX_PHOTOS_PER_EVENT = 2_000;

/** Bounds how much one user can reserve without finishing their uploads. */
export const MAX_PENDING_UPLOADS_PER_USER = 100;

/** Window for counting a user's in-progress uploads. */
export const PENDING_UPLOAD_WINDOW_MS = 60 * 60 * 1000;

export type QuotaUsage = {
  /** Bytes reserved by every photo row that exists. */
  reservedBytes: number;
  /** Photo rows in the target event. */
  eventPhotos: number;
  /** The user's recent still-pending uploads. */
  pendingForUser: number;
};

export type QuotaRequest = {
  totalBytes: number;
  fileCount: number;
};

/** Throws when a batch would break any storage safeguard. */
export function assertQuotaAllows(
  usage: QuotaUsage,
  request: QuotaRequest,
): void {
  if (usage.reservedBytes + request.totalBytes > STORAGE_BUDGET_BYTES) {
    throw new ConflictError(
      "The storage budget for this deployment is full. Delete some photos before uploading more.",
    );
  }
  if (usage.eventPhotos + request.fileCount > MAX_PHOTOS_PER_EVENT) {
    throw new ConflictError(
      `An event can hold at most ${MAX_PHOTOS_PER_EVENT.toLocaleString("en-IN")} photos.`,
    );
  }
  if (usage.pendingForUser + request.fileCount > MAX_PENDING_UPLOADS_PER_USER) {
    throw new ConflictError(
      "Too many uploads are still in progress. Finish or retry those before starting more.",
    );
  }
}

export function remainingBudgetBytes(reservedBytes: number): number {
  return Math.max(0, STORAGE_BUDGET_BYTES - reservedBytes);
}
