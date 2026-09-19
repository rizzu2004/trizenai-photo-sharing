import "server-only";
import { PhotoStatus } from "@/generated/prisma/enums";
import { idSchema, isValidId } from "@/lib/validation/common";
import {
  assertCanViewEvent,
  type Actor,
  type EventAccess,
} from "@/server/authz/policies";
import { db } from "@/server/db";
import { ForbiddenError, NotFoundError } from "@/server/errors";
import {
  getStorage,
  VIEW_URL_TTL_SECONDS,
  type StorageClient,
} from "@/server/storage";
import { parseInput } from "@/server/validate";

export const PHOTOS_PAGE_SIZE = 60;

export type PhotoListItem = {
  id: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  uploadedAt: Date | null;
  uploaderName: string;
  /** Short-lived presigned URL; the bucket itself is private. */
  viewUrl: string;
  /** Selected for the event's gallery. */
  selected: boolean;
  canDelete: boolean;
};

/** ALL photos, or only those SELECTED for the gallery. */
export type PhotoFilter = "all" | "selected";

export type PhotoPage = {
  photos: PhotoListItem[];
  /** Pass back as `cursor` to fetch the next page, or null when done. */
  nextCursor: string | null;
  /** ALL for the event owner, OWN for a team member. */
  scope: "ALL" | "OWN";
};

/**
 * Delete rule: the event owner may delete any photo. A team member may
 * delete only their own photos, and only while not selected for a gallery.
 */
export function canDeletePhoto(
  actor: Actor,
  access: EventAccess,
  photo: { uploadedById: string; selectedForGallery: boolean },
): boolean {
  if (access === "OWNER") return true;
  return photo.uploadedById === actor.id && !photo.selectedForGallery;
}

/**
 * A page of uploaded photos for an event. Owners see every photo; team
 * members see only their own. Pending and failed uploads are never listed.
 */
export async function listEventPhotos(
  actor: Actor,
  eventId: string,
  options: { cursor?: string | null; filter?: PhotoFilter } = {},
  storage: StorageClient = getStorage(),
): Promise<PhotoPage> {
  const access = await assertCanViewEvent(actor, eventId);
  const cursor =
    options.cursor && isValidId(options.cursor) ? options.cursor : null;

  const rows = await db.photo.findMany({
    where: {
      eventId,
      status: PhotoStatus.UPLOADED,
      ...(access === "MEMBER" ? { uploadedById: actor.id } : {}),
      ...(options.filter === "selected" ? { galleryPhotos: { some: {} } } : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: PHOTOS_PAGE_SIZE + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    select: {
      id: true,
      originalFilename: true,
      contentType: true,
      sizeBytes: true,
      uploadedAt: true,
      uploadedById: true,
      storageKey: true,
      uploadedBy: { select: { name: true } },
      _count: { select: { galleryPhotos: true } },
    },
  });

  const hasMore = rows.length > PHOTOS_PAGE_SIZE;
  const page = hasMore ? rows.slice(0, PHOTOS_PAGE_SIZE) : rows;

  const photos = await Promise.all(
    page.map(async (row) => ({
      id: row.id,
      filename: row.originalFilename,
      contentType: row.contentType,
      sizeBytes: row.sizeBytes,
      uploadedAt: row.uploadedAt,
      uploaderName: row.uploadedBy.name,
      viewUrl: await storage.presignGet(row.storageKey, {
        expiresInSeconds: VIEW_URL_TTL_SECONDS,
      }),
      selected: row._count.galleryPhotos > 0,
      canDelete: canDeletePhoto(actor, access, {
        uploadedById: row.uploadedById,
        selectedForGallery: row._count.galleryPhotos > 0,
      }),
    })),
  );

  return {
    photos,
    nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null,
    scope: access === "OWNER" ? "ALL" : "OWN",
  };
}

/**
 * Deletes a photo. Photos the actor may not see are reported as not found.
 *
 * The object is deleted before the row: if storage fails, nothing changes
 * and the delete can be retried. Deleting the row first could leave an
 * object that no longer counts against the storage budget.
 */
export async function deletePhoto(
  actor: Actor,
  photoId: unknown,
  storage: StorageClient = getStorage(),
): Promise<{ eventId: string }> {
  const id = parseInput(idSchema, photoId);
  const photo = await db.photo.findUnique({
    where: { id },
    select: {
      id: true,
      eventId: true,
      uploadedById: true,
      storageKey: true,
      _count: { select: { galleryPhotos: true } },
    },
  });
  if (!photo) throw new NotFoundError("Photo not found.");

  const access = await assertCanViewEvent(actor, photo.eventId);
  if (access === "MEMBER" && photo.uploadedById !== actor.id) {
    // Team members cannot see other people's photos, so don't confirm they exist.
    throw new NotFoundError("Photo not found.");
  }
  if (
    !canDeletePhoto(actor, access, {
      uploadedById: photo.uploadedById,
      selectedForGallery: photo._count.galleryPhotos > 0,
    })
  ) {
    throw new ForbiddenError(
      "This photo has been selected for the gallery. Ask your admin to remove it.",
    );
  }

  await storage.delete(photo.storageKey);
  await db.photo.delete({ where: { id: photo.id } });
  return { eventId: photo.eventId };
}
