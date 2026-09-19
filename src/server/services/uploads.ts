import "server-only";
import { generateRandomString } from "better-auth/crypto";
import { PhotoStatus } from "@/generated/prisma/enums";
import {
  bytesMatchContentType,
  SIGNATURE_BYTES_NEEDED,
} from "@/lib/file-signature";
import {
  completeUploadsSchema,
  createUploadBatchSchema,
  MAX_UPLOAD_BYTES,
} from "@/lib/validation/upload";
import { assertCanUpload, type Actor } from "@/server/authz/policies";
import { db } from "@/server/db";
import { logUnexpectedError, NotFoundError } from "@/server/errors";
import { enforceRateLimit, type RateLimitRule } from "@/server/rate-limit";
import {
  getStorage,
  UPLOAD_URL_TTL_SECONDS,
  type StorageClient,
} from "@/server/storage";
import { photoStorageKey } from "@/server/storage/keys";
import { parseInput } from "@/server/validate";
import { assertQuotaAllows, PENDING_UPLOAD_WINDOW_MS } from "./storage-quota";

/** Serialises storage reservations so concurrent batches can't overshoot the budget. */
const STORAGE_RESERVATION_LOCK = 2_026_091_401;

/**
 * Per-user request limits for the upload API. Real uploads send one signing
 * and one completion request per batch of up to 50 files, so these are far
 * above normal use (1,000 files a minute) while stopping request floods.
 */
export const UPLOAD_SIGN_RATE_LIMIT: RateLimitRule = {
  max: 20,
  windowSeconds: 60,
};
export const UPLOAD_COMPLETE_RATE_LIMIT: RateLimitRule = {
  max: 40,
  windowSeconds: 60,
};

const TOO_MANY_UPLOAD_REQUESTS =
  "Too many upload requests. Please wait a minute and try again.";

export type SignedUpload = {
  photoId: string;
  uploadUrl: string;
  filename: string;
  contentType: string;
  size: number;
};

export type UploadResult =
  | { photoId: string; status: "UPLOADED" }
  | { photoId: string; status: "FAILED"; error: string };

/**
 * Step 1 of an upload: reserve storage and hand out presigned PUT URLs.
 *
 * The per-user request limit comes first, then authorization (inaccessible
 * events are a 404), then input validation, then the quota check and row
 * creation inside one transaction holding an advisory lock, so parallel
 * requests cannot both squeeze under the budget. Each URL only accepts the
 * exact declared size and type.
 */
export async function createUploadBatch(
  actor: Actor,
  eventId: string,
  input: unknown,
  storage: StorageClient = getStorage(),
): Promise<{ uploads: SignedUpload[] }> {
  await enforceRateLimit(
    `upload:sign:${actor.id}`,
    UPLOAD_SIGN_RATE_LIMIT,
    TOO_MANY_UPLOAD_REQUESTS,
  );
  await assertCanUpload(actor, eventId);
  const { files } = parseInput(createUploadBatchSchema, input);
  const totalBytes = files.reduce((sum, file) => sum + file.size, 0);

  const photos = await db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${STORAGE_RESERVATION_LOCK})`;

      const reserved = await tx.photo.aggregate({ _sum: { sizeBytes: true } });
      const eventPhotos = await tx.photo.count({ where: { eventId } });
      const pendingForUser = await tx.photo.count({
        where: {
          uploadedById: actor.id,
          status: PhotoStatus.PENDING,
          createdAt: { gte: new Date(Date.now() - PENDING_UPLOAD_WINDOW_MS) },
        },
      });
      assertQuotaAllows(
        {
          reservedBytes: reserved._sum.sizeBytes ?? 0,
          eventPhotos,
          pendingForUser,
        },
        { totalBytes, fileCount: files.length },
      );

      const rows = files.map((file) => {
        const id = generateRandomString(24, "a-z", "0-9");
        return {
          id,
          eventId,
          uploadedById: actor.id,
          originalFilename: file.filename,
          contentType: file.contentType,
          sizeBytes: file.size,
          storageKey: photoStorageKey(eventId, id),
          status: PhotoStatus.PENDING,
        };
      });
      await tx.photo.createMany({ data: rows });
      return rows;
    },
    { maxWait: 10_000, timeout: 20_000 },
  );

  const uploads = await Promise.all(
    photos.map(async (photo) => ({
      photoId: photo.id,
      uploadUrl: await storage.presignPut(photo.storageKey, {
        contentType: photo.contentType,
        contentLength: photo.sizeBytes,
        expiresInSeconds: UPLOAD_URL_TTL_SECONDS,
      }),
      filename: photo.originalFilename,
      contentType: photo.contentType,
      size: photo.sizeBytes,
    })),
  );
  return { uploads };
}

/**
 * Step 2: verify what actually arrived in storage before a photo counts.
 * Only the uploader's own PENDING photos can be completed. A photo passes
 * when the object exists, matches the declared size (never above 20 MB) and
 * type, and its first bytes really are that image format.
 */
export async function completeUploads(
  actor: Actor,
  input: unknown,
  storage: StorageClient = getStorage(),
): Promise<{ results: UploadResult[] }> {
  await enforceRateLimit(
    `upload:complete:${actor.id}`,
    UPLOAD_COMPLETE_RATE_LIMIT,
    TOO_MANY_UPLOAD_REQUESTS,
  );
  const { photoIds } = parseInput(completeUploadsSchema, input);

  const photos = await db.photo.findMany({
    where: {
      id: { in: photoIds },
      uploadedById: actor.id,
      status: PhotoStatus.PENDING,
    },
    select: {
      id: true,
      eventId: true,
      storageKey: true,
      contentType: true,
      sizeBytes: true,
    },
  });
  if (photos.length === 0) {
    throw new NotFoundError("No matching uploads are waiting to be completed.");
  }

  // Access can be revoked between signing and completing.
  for (const eventId of new Set(photos.map((photo) => photo.eventId))) {
    await assertCanUpload(actor, eventId);
  }

  const byId = new Map(photos.map((photo) => [photo.id, photo]));
  const results: UploadResult[] = [];

  for (const photoId of photoIds) {
    const photo = byId.get(photoId);
    if (!photo) {
      results.push({
        photoId,
        status: "FAILED",
        error: "This upload is not waiting to be completed.",
      });
      continue;
    }

    let problem: string | null;
    try {
      problem = await findStorageProblem(photo, storage);
    } catch (error) {
      // Storage unreachable: leave the photo pending so the client can retry.
      logUnexpectedError(error, "uploads.completeUploads.verify");
      results.push({
        photoId,
        status: "FAILED",
        error: "Could not verify the upload right now. Please retry.",
      });
      continue;
    }

    if (problem) {
      await discardRejectedUpload(photo, storage);
      results.push({ photoId, status: "FAILED", error: problem });
      continue;
    }

    const updated = await db.photo.updateMany({
      where: { id: photo.id, status: PhotoStatus.PENDING },
      data: { status: PhotoStatus.UPLOADED, uploadedAt: new Date() },
    });
    results.push(
      updated.count === 1
        ? { photoId, status: "UPLOADED" }
        : {
            photoId,
            status: "FAILED",
            error: "This upload is not waiting to be completed.",
          },
    );
  }

  return { results };
}

type PendingPhoto = {
  id: string;
  storageKey: string;
  contentType: string;
  sizeBytes: number;
};

async function findStorageProblem(
  photo: PendingPhoto,
  storage: StorageClient,
): Promise<string | null> {
  const object = await storage.head(photo.storageKey);
  if (!object) return "The file never reached storage. Please retry.";
  if (object.size > MAX_UPLOAD_BYTES) return "The file is larger than 20 MB.";
  if (object.size !== photo.sizeBytes)
    return "The stored file size does not match the upload.";
  if (object.contentType !== null && object.contentType !== photo.contentType) {
    return "The stored file type does not match the upload.";
  }

  const firstBytes = await storage.readRange(
    photo.storageKey,
    SIGNATURE_BYTES_NEEDED,
  );
  if (!firstBytes || !bytesMatchContentType(firstBytes, photo.contentType)) {
    return "The file is not a valid JPEG, PNG or WebP image.";
  }
  return null;
}

/**
 * Removes a rejected upload: the object first, then its row (which releases
 * the reserved bytes). If the object cannot be removed, the row is kept as
 * FAILED so it keeps counting against the storage budget.
 */
async function discardRejectedUpload(
  photo: PendingPhoto,
  storage: StorageClient,
): Promise<void> {
  try {
    await storage.delete(photo.storageKey);
    await db.photo.delete({ where: { id: photo.id } });
  } catch (error) {
    logUnexpectedError(error, "uploads.discardRejectedUpload");
    await db.photo
      .updateMany({
        where: { id: photo.id, status: PhotoStatus.PENDING },
        data: { status: PhotoStatus.FAILED },
      })
      .catch((updateError: unknown) =>
        logUnexpectedError(
          updateError,
          "uploads.discardRejectedUpload.markFailed",
        ),
      );
  }
}
