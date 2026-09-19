import "server-only";
import { GalleryStatus, PhotoStatus } from "@/generated/prisma/enums";
import { isValidId } from "@/lib/validation/common";
import { gallerySlugSchema, pinSchema } from "@/lib/validation/gallery";
import { clientFingerprint } from "@/server/client-address";
import { db } from "@/server/db";
import {
  NotFoundError,
  RateLimitedError,
  UnauthorizedError,
  ValidationError,
} from "@/server/errors";
import { verifyPin } from "@/server/gallery-access/pin";
import {
  ACCESS_TOKEN_TTL_SECONDS,
  createAccessToken,
  readAccessToken,
} from "@/server/gallery-access/token";
import {
  clearRateLimit,
  consumeRateLimit,
  refundRateLimit,
  type RateLimitRule,
} from "@/server/rate-limit";
import { appSubkey } from "@/server/secrets";
import {
  getStorage,
  VIEW_URL_TTL_SECONDS,
  type StorageClient,
} from "@/server/storage";

// Customer-facing gallery access. Customers have no account: they prove they
// know the gallery's PIN once and then hold a signed, expiring access token.

export const GALLERY_PAGE_SIZE = 60;

/** PIN attempts from one client address for one gallery. */
export const PIN_ATTEMPTS_PER_CLIENT: RateLimitRule = {
  max: 5,
  windowSeconds: 15 * 60,
};

/**
 * Failed PIN attempts for one gallery from all clients together, so guessing
 * stays slow even when spread over many addresses: at most 2,400 guesses a
 * day against 1,000,000 possible PINs.
 */
export const PIN_FAILURES_PER_GALLERY: RateLimitRule = {
  max: 100,
  windowSeconds: 60 * 60,
};

export const GALLERY_UNAVAILABLE_MESSAGE = "This gallery is not available.";

type PublishedGallery = {
  id: string;
  slug: string;
  title: string;
  pinHash: string;
  pinVersion: number;
  eventDate: Date | null;
};

/**
 * A published gallery by its share-link slug. Malformed, unknown and
 * unpublished slugs all return null, so none of them can be told apart.
 */
async function findPublishedGallery(
  slug: unknown,
): Promise<PublishedGallery | null> {
  const parsed = gallerySlugSchema.safeParse(slug);
  if (!parsed.success) return null;

  const gallery = await db.gallery.findUnique({
    where: { slug: parsed.data, status: GalleryStatus.PUBLISHED },
    select: {
      id: true,
      slug: true,
      title: true,
      pinHash: true,
      pinVersion: true,
      event: { select: { eventDate: true } },
    },
  });
  // A published gallery always has a PIN (database CHECK constraint).
  if (!gallery?.pinHash) return null;
  return {
    id: gallery.id,
    slug: gallery.slug,
    title: gallery.title,
    pinHash: gallery.pinHash,
    pinVersion: gallery.pinVersion,
    eventDate: gallery.event.eventDate,
  };
}

const nowInSeconds = (now: Date) => Math.floor(now.getTime() / 1000);

function tooManyAttempts(retryAfterSeconds: number): RateLimitedError {
  const minutes = Math.ceil(retryAfterSeconds / 60);
  return new RateLimitedError(
    retryAfterSeconds,
    `Too many incorrect attempts. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`,
  );
}

export type UnlockedGallery = {
  /** The validated slug, for scoping the access cookie. */
  slug: string;
  token: string;
  maxAgeSeconds: number;
};

/**
 * Checks a customer's PIN for a published gallery and, if it is right,
 * issues a signed access token for the gallery's current PIN version.
 *
 * Guessing is limited before the PIN is checked: per client address for
 * this gallery, and for the gallery as a whole. Each attempt reserves its
 * slot atomically first, so parallel guesses cannot exceed either limit. A
 * correct PIN hands the gallery-wide slot back and clears the client's
 * counter, so only failures count against the gallery.
 */
export async function unlockGallery(
  input: { slug: unknown; pin: unknown },
  client: { ip: string | null },
  now = new Date(),
): Promise<UnlockedGallery> {
  const gallery = await findPublishedGallery(input.slug);
  if (!gallery) throw new NotFoundError(GALLERY_UNAVAILABLE_MESSAGE);

  const pin = pinSchema.safeParse(input.pin);
  if (!pin.success) {
    throw new ValidationError("Enter the 6-digit PIN.", {
      pin: ["Enter the 6-digit PIN."],
    });
  }

  const clientKey = `pin:${gallery.id}:${clientFingerprint(appSubkey("client-address"), client.ip)}`;
  const galleryKey = `pin:${gallery.id}`;

  const clientHit = await consumeRateLimit(
    clientKey,
    PIN_ATTEMPTS_PER_CLIENT,
    now,
  );
  if (!clientHit.allowed) throw tooManyAttempts(clientHit.retryAfterSeconds);

  const galleryHit = await consumeRateLimit(
    galleryKey,
    PIN_FAILURES_PER_GALLERY,
    now,
  );
  if (!galleryHit.allowed) {
    // The gallery is locked for everyone; don't also use up this client's attempts.
    await refundRateLimit(clientKey, clientHit);
    throw tooManyAttempts(galleryHit.retryAfterSeconds);
  }

  if (!(await verifyPin(pin.data, gallery.pinHash))) {
    throw new UnauthorizedError("Incorrect PIN. Please try again.");
  }

  await Promise.all([
    refundRateLimit(galleryKey, galleryHit),
    clearRateLimit(clientKey),
  ]);
  return {
    slug: gallery.slug,
    token: createAccessToken(
      appSubkey("gallery-access-token"),
      { galleryId: gallery.id, pinVersion: gallery.pinVersion },
      nowInSeconds(now),
    ),
    maxAgeSeconds: ACCESS_TOKEN_TTL_SECONDS,
  };
}

export type CustomerPhoto = {
  id: string;
  /** Short-lived presigned URL; the bucket itself is private. */
  viewUrl: string;
};

export type CustomerGalleryView =
  | { status: "NOT_FOUND" }
  | { status: "PIN_REQUIRED" }
  | {
      status: "GRANTED";
      gallery: { title: string; eventDate: Date | null; photoCount: number };
      photos: CustomerPhoto[];
      /** Pass back as `cursor` for the next page, or null on the last page. */
      nextCursor: string | null;
    };

/**
 * What a customer may see, re-checked on every request:
 * - the gallery exists and is published (unpublishing hides it at once);
 * - the access token is authentic and unexpired;
 * - it was issued for this gallery and for its current PIN version (a PIN
 *   reset invalidates every earlier token).
 *
 * Only photos selected for this gallery and successfully uploaded are
 * listed, each through a presigned URL issued only after those checks. The
 * customer never supplies a photo id or storage key, so no other object can
 * be requested through a gallery.
 */
export async function viewCustomerGallery(
  input: {
    slug: unknown;
    token: string | null | undefined;
    cursor?: string | null;
  },
  storage: StorageClient = getStorage(),
  now = new Date(),
): Promise<CustomerGalleryView> {
  const gallery = await findPublishedGallery(input.slug);
  if (!gallery) return { status: "NOT_FOUND" };

  const claims = readAccessToken(
    appSubkey("gallery-access-token"),
    input.token,
    nowInSeconds(now),
  );
  if (
    !claims ||
    claims.galleryId !== gallery.id ||
    claims.pinVersion !== gallery.pinVersion
  ) {
    return { status: "PIN_REQUIRED" };
  }

  const inThisGallery = {
    status: PhotoStatus.UPLOADED,
    galleryPhotos: {
      some: {
        galleryId: gallery.id,
        gallery: { status: GalleryStatus.PUBLISHED },
      },
    },
  };
  const cursor = input.cursor && isValidId(input.cursor) ? input.cursor : null;

  const [photoCount, rows] = await Promise.all([
    db.photo.count({ where: inThisGallery }),
    db.photo.findMany({
      where: inThisGallery,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: GALLERY_PAGE_SIZE + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: { id: true, storageKey: true },
    }),
  ]);

  const hasMore = rows.length > GALLERY_PAGE_SIZE;
  const page = hasMore ? rows.slice(0, GALLERY_PAGE_SIZE) : rows;
  const photos = await Promise.all(
    page.map(async (row) => ({
      id: row.id,
      viewUrl: await storage.presignGet(row.storageKey, {
        expiresInSeconds: VIEW_URL_TTL_SECONDS,
      }),
    })),
  );

  return {
    status: "GRANTED",
    gallery: {
      title: gallery.title,
      eventDate: gallery.eventDate,
      photoCount,
    },
    photos,
    nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null,
  };
}

/** Validates a slug for callers that need it before any lookup (e.g. clearing a cookie). */
export function parseGallerySlug(slug: unknown): string {
  const parsed = gallerySlugSchema.safeParse(slug);
  if (!parsed.success) throw new NotFoundError(GALLERY_UNAVAILABLE_MESSAGE);
  return parsed.data;
}
