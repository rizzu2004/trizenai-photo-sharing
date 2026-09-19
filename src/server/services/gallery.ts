import "server-only";
import { randomBytes } from "node:crypto";
import { GalleryStatus, PhotoStatus } from "@/generated/prisma/enums";
import {
  galleryEventSchema,
  galleryTitleSchema,
  photoSelectionSchema,
  setGalleryPinSchema,
} from "@/lib/validation/gallery";
import { assertCanManageEvent, type Actor } from "@/server/authz/policies";
import { db } from "@/server/db";
import { ConflictError } from "@/server/errors";
import { generatePin, hashPin } from "@/server/gallery-access/pin";
import { isUniqueConstraintError } from "@/server/prisma-errors";
import { enforceRateLimit, type RateLimitRule } from "@/server/rate-limit";
import { parseInput } from "@/server/validate";
import { MAX_PHOTOS_PER_EVENT } from "./storage-quota";

// Every function here is for the event's owner only: team members get 403,
// anyone else 404 (see assertCanManageEvent).

/**
 * PIN changes per admin. Hashing a PIN is deliberately expensive, so this
 * stops scripted resets from burning server resources.
 */
export const PIN_CHANGE_RATE_LIMIT: RateLimitRule = {
  max: 10,
  windowSeconds: 10 * 60,
};

/** 128 random bits, URL-safe. The link is unguessable, and the PIN is still required. */
export function generateGallerySlug(): string {
  return randomBytes(16).toString("base64url");
}

export type GalleryState = "NOT_STARTED" | "DRAFT" | "PUBLISHED";

export type GalleryOverview = {
  state: GalleryState;
  slug: string | null;
  title: string;
  hasPin: boolean;
  publishedAt: Date | null;
  uploadedPhotoCount: number;
  /** Selected photos that customers can actually see (successfully uploaded). */
  selectedPhotoCount: number;
};

/** Selected photos that count: in this gallery and successfully uploaded. */
const visibleSelection = (galleryId: string) => ({
  galleryId,
  photo: { status: PhotoStatus.UPLOADED },
});

export async function getGalleryOverview(
  actor: Actor,
  eventId: string,
): Promise<GalleryOverview> {
  await assertCanManageEvent(actor, eventId);
  const event = await db.event.findUniqueOrThrow({
    where: { id: eventId },
    select: {
      name: true,
      gallery: {
        select: {
          id: true,
          slug: true,
          title: true,
          status: true,
          pinHash: true,
          publishedAt: true,
        },
      },
      _count: {
        select: { photos: { where: { status: PhotoStatus.UPLOADED } } },
      },
    },
  });
  const { gallery } = event;
  const selectedPhotoCount = gallery
    ? await db.galleryPhoto.count({ where: visibleSelection(gallery.id) })
    : 0;

  return {
    state: !gallery
      ? "NOT_STARTED"
      : gallery.status === GalleryStatus.PUBLISHED
        ? "PUBLISHED"
        : "DRAFT",
    slug: gallery?.slug ?? null,
    title: gallery?.title ?? event.name,
    hasPin: Boolean(gallery?.pinHash),
    publishedAt: gallery?.publishedAt ?? null,
    uploadedPhotoCount: event._count.photos,
    selectedPhotoCount,
  };
}

const gallerySelect = { id: true, status: true } as const;

/** The event's gallery, created as a draft (titled after the event) on first use. */
async function ensureGallery(eventId: string) {
  const existing = await db.gallery.findUnique({
    where: { eventId },
    select: gallerySelect,
  });
  if (existing) return existing;

  const event = await db.event.findUniqueOrThrow({
    where: { id: eventId },
    select: { name: true },
  });
  try {
    return await db.gallery.create({
      data: { eventId, slug: generateGallerySlug(), title: event.name },
      select: gallerySelect,
    });
  } catch (error) {
    // A concurrent request created it first.
    if (!isUniqueConstraintError(error)) throw error;
    return db.gallery.findUniqueOrThrow({
      where: { eventId },
      select: gallerySelect,
    });
  }
}

/**
 * Adds photos to, or removes them from, the gallery. Only this event's
 * successfully uploaded photos can be added: other ids (another event's
 * photos, pending or failed uploads, unknown ids) are ignored, and the
 * database's composite foreign keys reject cross-event rows regardless.
 * Changes to a published gallery are visible to customers immediately.
 */
export async function setPhotoSelection(
  actor: Actor,
  input: unknown,
): Promise<{ selectedPhotoCount: number }> {
  const { eventId, photoIds, selected } = parseInput(
    photoSelectionSchema,
    input,
  );
  await assertCanManageEvent(actor, eventId);

  if (!selected) {
    const gallery = await db.gallery.findUnique({
      where: { eventId },
      select: { id: true },
    });
    if (!gallery) return { selectedPhotoCount: 0 };
    await db.galleryPhoto.deleteMany({
      where: { galleryId: gallery.id, photoId: { in: photoIds } },
    });
    return {
      selectedPhotoCount: await db.galleryPhoto.count({
        where: visibleSelection(gallery.id),
      }),
    };
  }

  const gallery = await ensureGallery(eventId);
  const photos = await db.photo.findMany({
    where: { id: { in: photoIds }, eventId, status: PhotoStatus.UPLOADED },
    select: { id: true },
  });
  await db.galleryPhoto.createMany({
    data: photos.map((photo) => ({
      galleryId: gallery.id,
      photoId: photo.id,
      eventId,
    })),
    skipDuplicates: true,
  });
  return {
    selectedPhotoCount: await db.galleryPhoto.count({
      where: visibleSelection(gallery.id),
    }),
  };
}

/** Selects every successfully uploaded photo of the event. */
export async function selectAllUploadedPhotos(
  actor: Actor,
  input: unknown,
): Promise<{ selectedPhotoCount: number }> {
  const { eventId } = parseInput(galleryEventSchema, input);
  await assertCanManageEvent(actor, eventId);
  const gallery = await ensureGallery(eventId);

  const photos = await db.photo.findMany({
    where: { eventId, status: PhotoStatus.UPLOADED },
    select: { id: true },
    take: MAX_PHOTOS_PER_EVENT,
  });
  await db.galleryPhoto.createMany({
    data: photos.map((photo) => ({
      galleryId: gallery.id,
      photoId: photo.id,
      eventId,
    })),
    skipDuplicates: true,
  });
  return {
    selectedPhotoCount: await db.galleryPhoto.count({
      where: visibleSelection(gallery.id),
    }),
  };
}

/** Removes every photo from the gallery. */
export async function clearPhotoSelection(
  actor: Actor,
  input: unknown,
): Promise<{ selectedPhotoCount: number }> {
  const { eventId } = parseInput(galleryEventSchema, input);
  await assertCanManageEvent(actor, eventId);
  await db.galleryPhoto.deleteMany({ where: { eventId } });
  return { selectedPhotoCount: 0 };
}

/**
 * Sets the gallery PIN: the admin's choice, or a random one. Only a salted
 * hash is stored, so the PIN is returned this once for the admin to share.
 * The PIN version is bumped, which signs out every customer who unlocked
 * the gallery with an earlier PIN.
 */
export async function setGalleryPin(
  actor: Actor,
  input: unknown,
): Promise<{ pin: string }> {
  const { eventId, pin: chosenPin } = parseInput(setGalleryPinSchema, input);
  await assertCanManageEvent(actor, eventId);
  await enforceRateLimit(
    `pin-change:${actor.id}`,
    PIN_CHANGE_RATE_LIMIT,
    "Too many PIN changes. Please wait a few minutes and try again.",
  );
  const gallery = await ensureGallery(eventId);

  const pin = chosenPin ?? generatePin();
  await db.gallery.update({
    where: { id: gallery.id },
    data: { pinHash: await hashPin(pin), pinVersion: { increment: 1 } },
  });
  return { pin };
}

/** Publishes the gallery. Requires a PIN and at least one selected photo. */
export async function publishGallery(
  actor: Actor,
  input: unknown,
): Promise<void> {
  const { eventId } = parseInput(galleryEventSchema, input);
  await assertCanManageEvent(actor, eventId);

  const gallery = await db.gallery.findUnique({
    where: { eventId },
    select: { id: true, pinHash: true },
  });
  const selectedPhotoCount = gallery
    ? await db.galleryPhoto.count({ where: visibleSelection(gallery.id) })
    : 0;
  if (!gallery || selectedPhotoCount === 0) {
    throw new ConflictError(
      "Select at least one photo before publishing the gallery.",
    );
  }
  if (!gallery.pinHash) {
    throw new ConflictError("Set a PIN before publishing the gallery.");
  }

  // Publishing an already published gallery changes nothing.
  await db.gallery.updateMany({
    where: { id: gallery.id, status: GalleryStatus.DRAFT },
    data: { status: GalleryStatus.PUBLISHED, publishedAt: new Date() },
  });
}

/**
 * Takes the gallery offline. Customers lose access on their next request,
 * because every request checks that the gallery is published. Their access
 * tokens are not revoked: if the gallery is published again with the same
 * PIN, they can continue until the tokens expire. Change the PIN to revoke.
 */
export async function unpublishGallery(
  actor: Actor,
  input: unknown,
): Promise<void> {
  const { eventId } = parseInput(galleryEventSchema, input);
  await assertCanManageEvent(actor, eventId);
  await db.gallery.updateMany({
    where: { eventId, status: GalleryStatus.PUBLISHED },
    data: { status: GalleryStatus.DRAFT, publishedAt: null },
  });
}

export async function updateGalleryTitle(
  actor: Actor,
  input: unknown,
): Promise<void> {
  const { eventId, title } = parseInput(galleryTitleSchema, input);
  await assertCanManageEvent(actor, eventId);
  const gallery = await ensureGallery(eventId);
  await db.gallery.update({ where: { id: gallery.id }, data: { title } });
}
