import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GalleryStatus, PhotoStatus } from "@/generated/prisma/enums";
import { clientFingerprint } from "@/server/client-address";
import { db } from "@/server/db";
import {
  NotFoundError,
  RateLimitedError,
  UnauthorizedError,
  ValidationError,
} from "@/server/errors";
import { hashPin } from "@/server/gallery-access/pin";
import { ACCESS_TOKEN_TTL_SECONDS } from "@/server/gallery-access/token";
import { appSubkey } from "@/server/secrets";
import {
  GALLERY_PAGE_SIZE,
  PIN_ATTEMPTS_PER_CLIENT,
  PIN_FAILURES_PER_GALLERY,
  unlockGallery,
  viewCustomerGallery,
} from "@/server/services/customer-gallery";
import {
  generateGallerySlug,
  publishGallery,
  setGalleryPin,
  setPhotoSelection,
  unpublishGallery,
} from "@/server/services/gallery";
import { FakeStorage } from "@/server/storage/fake";
import {
  asActor,
  createAdmin,
  createEvent,
  createPhoto,
} from "../helpers/factories";

const PIN = "482917";
const OTHER_PIN = "135790";
const alice = { ip: "203.0.113.10" };
const bob = { ip: "198.51.100.20" };

// Hashing is deliberately slow, so each PIN is hashed once for the file.
const pinHashes = { main: "", other: "" };
beforeAll(async () => {
  [pinHashes.main, pinHashes.other] = await Promise.all([
    hashPin(PIN),
    hashPin(OTHER_PIN),
  ]);
});

/**
 * A published gallery, inserted directly (the admin flow that produces one
 * is covered in gallery.test.ts).
 */
async function publishedGallery(
  eventId: string,
  title: string,
  pinHash: string,
  photoIds: string[],
) {
  const gallery = await db.gallery.create({
    data: {
      eventId,
      slug: generateGallerySlug(),
      title,
      pinHash,
      pinVersion: 1,
      status: GalleryStatus.PUBLISHED,
      publishedAt: new Date(),
    },
  });
  await db.galleryPhoto.createMany({
    data: photoIds.map((photoId) => ({
      galleryId: gallery.id,
      photoId,
      eventId,
    })),
  });
  return gallery;
}

async function seed() {
  const admin = asActor(await createAdmin("Admin"));
  const otherAdmin = asActor(await createAdmin("Other admin"));
  const event = await createEvent(admin.id, "Wedding");
  const otherEvent = await createEvent(otherAdmin.id, "Other wedding");

  const selected = [
    await createPhoto(event.id, admin.id),
    await createPhoto(event.id, admin.id),
  ];
  const unselected = await createPhoto(event.id, admin.id);
  const pending = await createPhoto(event.id, admin.id, PhotoStatus.PENDING);
  const otherPhoto = await createPhoto(otherEvent.id, otherAdmin.id);

  const gallery = await publishedGallery(event.id, "Wedding", pinHashes.main, [
    ...selected.map((photo) => photo.id),
    // Defence in depth: even a pending upload that somehow ended up in the
    // gallery must never be shown.
    pending.id,
  ]);
  // A second workspace with its own published gallery.
  const otherGallery = await publishedGallery(
    otherEvent.id,
    "Other wedding",
    pinHashes.other,
    [otherPhoto.id],
  );

  return {
    admin,
    otherAdmin,
    event,
    gallery,
    selected,
    unselected,
    pending,
    otherEvent,
    otherGallery,
    otherPhoto,
  };
}

let s: Awaited<ReturnType<typeof seed>>;
let storage: FakeStorage;

beforeEach(async () => {
  s = await seed();
  storage = new FakeStorage();
});

const view = (slug: unknown, token?: string | null, now?: Date) =>
  viewCustomerGallery({ slug, token }, storage, now);

const clientKey = (galleryId: string, ip: string) =>
  `pin:${galleryId}:${clientFingerprint(appSubkey("client-address"), ip)}`;

describe("opening a gallery link", () => {
  it("asks for the PIN before showing anything", async () => {
    expect(await view(s.gallery.slug)).toEqual({ status: "PIN_REQUIRED" });
    expect(storage.presignedGets).toEqual([]);
  });

  it("treats malformed, unknown and unpublished links identically", async () => {
    await unpublishGallery(s.otherAdmin, { eventId: s.otherEvent.id });

    for (const slug of [
      "../../etc/passwd",
      "",
      42,
      "doesNotExistButLooksFine",
      s.otherGallery.slug,
    ]) {
      expect(await view(slug)).toEqual({ status: "NOT_FOUND" });
    }
  });
});

describe("unlocking with a PIN", () => {
  it("rejects an incorrect PIN without granting access", async () => {
    await expect(
      unlockGallery({ slug: s.gallery.slug, pin: "000001" }, alice),
    ).rejects.toThrow(UnauthorizedError);
  });

  it("rejects a malformed PIN without using up an attempt", async () => {
    for (const pin of ["12345", "abcdef", "", null]) {
      await expect(
        unlockGallery({ slug: s.gallery.slug, pin }, alice),
      ).rejects.toBeInstanceOf(ValidationError);
    }
    expect(await db.accessRateLimit.count()).toBe(0);
  });

  it("refuses to unlock an unpublished or unknown gallery (404)", async () => {
    await unpublishGallery(s.admin, { eventId: s.event.id });
    await expect(
      unlockGallery({ slug: s.gallery.slug, pin: PIN }, alice),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      unlockGallery({ slug: "doesNotExistButLooksFine", pin: PIN }, alice),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("does not accept another gallery's PIN", async () => {
    await expect(
      unlockGallery({ slug: s.gallery.slug, pin: OTHER_PIN }, alice),
    ).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it("grants access with the correct PIN: only selected, uploaded photos", async () => {
    const { token, maxAgeSeconds, slug } = await unlockGallery(
      { slug: s.gallery.slug, pin: PIN },
      alice,
    );
    expect(slug).toBe(s.gallery.slug);
    expect(maxAgeSeconds).toBe(ACCESS_TOKEN_TTL_SECONDS);
    // The token carries only the gallery id, PIN version and expiry.
    const claims = JSON.parse(
      Buffer.from(token.split(".")[1]!, "base64url").toString("utf8"),
    ) as Record<string, unknown>;
    expect(Object.keys(claims).sort()).toEqual(["exp", "g", "v"]);
    expect(claims).toMatchObject({ g: s.gallery.id, v: s.gallery.pinVersion });

    const result = await view(s.gallery.slug, token);

    expect(result).toMatchObject({
      status: "GRANTED",
      gallery: { title: "Wedding", photoCount: 2 },
      nextCursor: null,
    });
    const photos = result.status === "GRANTED" ? result.photos : [];
    expect(photos.map((photo) => photo.id).sort()).toEqual(
      s.selected.map((photo) => photo.id).sort(),
    );
    // Presigned URLs were issued for exactly those objects, and nothing else
    // (no storage keys, uploader or file details) reaches the customer.
    expect(storage.presignedGets.sort()).toEqual(
      s.selected.map((photo) => photo.storageKey).sort(),
    );
    expect(Object.keys(photos[0]!).sort()).toEqual(["id", "viewUrl"]);
    expect(JSON.stringify(result)).not.toContain(s.unselected.id);
    expect(JSON.stringify(result)).not.toContain(s.pending.id);
  });

  it("reflects selection changes immediately", async () => {
    const { token } = await unlockGallery(
      { slug: s.gallery.slug, pin: PIN },
      alice,
    );
    await setPhotoSelection(s.admin, {
      eventId: s.event.id,
      photoIds: [s.selected[0]!.id],
      selected: false,
    });

    const result = await view(s.gallery.slug, token);
    expect(
      result.status === "GRANTED" && result.photos.map((p) => p.id),
    ).toEqual([s.selected[1]!.id]);
  });
});

describe("customer sessions", () => {
  it("does not accept a token for another gallery", async () => {
    const { token } = await unlockGallery(
      { slug: s.gallery.slug, pin: PIN },
      alice,
    );
    expect(await view(s.otherGallery.slug, token)).toEqual({
      status: "PIN_REQUIRED",
    });
    expect(storage.presignedGets).not.toContain(s.otherPhoto.storageKey);
  });

  it("rejects tampered and expired tokens", async () => {
    const { token } = await unlockGallery(
      { slug: s.gallery.slug, pin: PIN },
      alice,
    );

    expect(await view(s.gallery.slug, `${token.slice(0, -1)}A`)).toEqual({
      status: "PIN_REQUIRED",
    });
    expect(await view(s.gallery.slug, "v1.e30.AAAA")).toEqual({
      status: "PIN_REQUIRED",
    });

    const later = new Date(Date.now() + (ACCESS_TOKEN_TTL_SECONDS + 5) * 1000);
    expect(await view(s.gallery.slug, token, later)).toEqual({
      status: "PIN_REQUIRED",
    });
  });

  it("signs everyone out when the PIN is reset", async () => {
    const { token } = await unlockGallery(
      { slug: s.gallery.slug, pin: PIN },
      alice,
    );
    expect((await view(s.gallery.slug, token)).status).toBe("GRANTED");

    const { pin: newPin } = await setGalleryPin(s.admin, {
      eventId: s.event.id,
    });

    expect(await view(s.gallery.slug, token)).toEqual({
      status: "PIN_REQUIRED",
    });
    await expect(
      unlockGallery({ slug: s.gallery.slug, pin: PIN }, alice),
    ).rejects.toBeInstanceOf(UnauthorizedError);
    const renewed = await unlockGallery(
      { slug: s.gallery.slug, pin: newPin },
      alice,
    );
    expect((await view(s.gallery.slug, renewed.token)).status).toBe("GRANTED");
  });

  it("denies a valid session as soon as the gallery is unpublished", async () => {
    const { token } = await unlockGallery(
      { slug: s.gallery.slug, pin: PIN },
      alice,
    );
    await unpublishGallery(s.admin, { eventId: s.event.id });

    expect(await view(s.gallery.slug, token)).toEqual({ status: "NOT_FOUND" });
    expect(storage.presignedGets).toEqual([]);

    // Republishing with the same PIN restores unexpired sessions (documented);
    // resetting the PIN is how an admin revokes them.
    await publishGallery(s.admin, { eventId: s.event.id });
    expect((await view(s.gallery.slug, token)).status).toBe("GRANTED");
  });
});

describe("PIN attempt limits", () => {
  it(`locks a client out after ${PIN_ATTEMPTS_PER_CLIENT.max} attempts, even with the correct PIN`, async () => {
    for (let i = 0; i < PIN_ATTEMPTS_PER_CLIENT.max; i++) {
      await expect(
        unlockGallery({ slug: s.gallery.slug, pin: "000001" }, alice),
      ).rejects.toBeInstanceOf(UnauthorizedError);
    }

    const error = await unlockGallery(
      { slug: s.gallery.slug, pin: PIN },
      alice,
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RateLimitedError);
    expect((error as RateLimitedError).retryAfterSeconds).toBeGreaterThan(0);
    expect((error as Error).message).toMatch(/Try again in \d+ minutes?\./);

    // Other clients are unaffected.
    await expect(
      unlockGallery({ slug: s.gallery.slug, pin: PIN }, bob),
    ).resolves.toMatchObject({ slug: s.gallery.slug });
  });

  it("cannot be bypassed with parallel guesses", async () => {
    const outcomes = await Promise.allSettled(
      Array.from({ length: 12 }, () =>
        unlockGallery({ slug: s.gallery.slug, pin: "000001" }, alice),
      ),
    );
    const reasons = outcomes.map((o) =>
      o.status === "rejected" ? o.reason : null,
    );

    expect(reasons.filter((r) => r instanceof UnauthorizedError)).toHaveLength(
      PIN_ATTEMPTS_PER_CLIENT.max,
    );
    expect(reasons.filter((r) => r instanceof RateLimitedError)).toHaveLength(
      12 - PIN_ATTEMPTS_PER_CLIENT.max,
    );
  });

  it("counts clients separately per gallery", async () => {
    for (let i = 0; i < PIN_ATTEMPTS_PER_CLIENT.max; i++) {
      await unlockGallery({ slug: s.gallery.slug, pin: "000001" }, alice).catch(
        () => undefined,
      );
    }
    await expect(
      unlockGallery({ slug: s.otherGallery.slug, pin: OTHER_PIN }, alice),
    ).resolves.toBeDefined();
  });

  it("clears a client's failures after a correct PIN and only counts failures against the gallery", async () => {
    for (let i = 0; i < 3; i++) {
      await unlockGallery({ slug: s.gallery.slug, pin: "000001" }, alice).catch(
        () => undefined,
      );
    }
    await unlockGallery({ slug: s.gallery.slug, pin: PIN }, alice);
    await unlockGallery({ slug: s.gallery.slug, pin: PIN }, bob);

    expect(
      await db.accessRateLimit.findUnique({
        where: { key: clientKey(s.gallery.id, alice.ip) },
      }),
    ).toBeNull();
    expect(
      (
        await db.accessRateLimit.findUniqueOrThrow({
          where: { key: `pin:${s.gallery.id}` },
        })
      ).count,
    ).toBe(3);
  });

  it(`locks the gallery for everyone after ${PIN_FAILURES_PER_GALLERY.max} failures, without using up clients' attempts`, async () => {
    const { token: aliceToken } = await unlockGallery(
      { slug: s.gallery.slug, pin: PIN },
      alice,
    );
    // Simulate a distributed guessing attack that used up the gallery's budget.
    await db.accessRateLimit.upsert({
      where: { key: `pin:${s.gallery.id}` },
      create: {
        key: `pin:${s.gallery.id}`,
        count: PIN_FAILURES_PER_GALLERY.max,
        resetAt: new Date(Date.now() + 30 * 60 * 1000),
      },
      update: {
        count: PIN_FAILURES_PER_GALLERY.max,
        resetAt: new Date(Date.now() + 30 * 60 * 1000),
      },
    });

    await expect(
      unlockGallery({ slug: s.gallery.slug, pin: PIN }, bob),
    ).rejects.toBeInstanceOf(RateLimitedError);
    expect(
      (
        await db.accessRateLimit.findUniqueOrThrow({
          where: { key: clientKey(s.gallery.id, bob.ip) },
        })
      ).count,
    ).toBe(0);
    // Customers who already unlocked keep their access.
    expect((await view(s.gallery.slug, aliceToken)).status).toBe("GRANTED");
    // Another gallery is unaffected.
    await expect(
      unlockGallery({ slug: s.otherGallery.slug, pin: OTHER_PIN }, bob),
    ).resolves.toBeDefined();
  });

  it("puts clients without a trusted address into one shared bucket", async () => {
    for (let i = 0; i < PIN_ATTEMPTS_PER_CLIENT.max; i++) {
      await unlockGallery(
        { slug: s.gallery.slug, pin: "000001" },
        { ip: null },
      ).catch(() => undefined);
    }
    await expect(
      unlockGallery({ slug: s.gallery.slug, pin: PIN }, { ip: null }),
    ).rejects.toBeInstanceOf(RateLimitedError);
  });
});

describe("browsing", () => {
  it(`pages through large galleries ${GALLERY_PAGE_SIZE} photos at a time`, async () => {
    const extra = Array.from({ length: GALLERY_PAGE_SIZE }, (_, i) => ({
      id: `extra${String(i).padStart(3, "0")}`,
      eventId: s.event.id,
      uploadedById: s.admin.id,
      originalFilename: `p${i}.jpg`,
      storageKey: `events/${s.event.id}/photos/extra${i}`,
      contentType: "image/jpeg",
      sizeBytes: 10,
      status: PhotoStatus.UPLOADED,
      createdAt: new Date(Date.now() + (i + 1) * 1000),
    }));
    await db.photo.createMany({ data: extra });
    await db.galleryPhoto.createMany({
      data: extra.map((photo) => ({
        galleryId: s.gallery.id,
        photoId: photo.id,
        eventId: s.event.id,
      })),
    });
    const { token } = await unlockGallery(
      { slug: s.gallery.slug, pin: PIN },
      alice,
    );

    const first = await viewCustomerGallery(
      { slug: s.gallery.slug, token },
      storage,
    );
    if (first.status !== "GRANTED") throw new Error("expected access");
    expect(first.gallery.photoCount).toBe(GALLERY_PAGE_SIZE + 2);
    expect(first.photos).toHaveLength(GALLERY_PAGE_SIZE);

    const second = await viewCustomerGallery(
      { slug: s.gallery.slug, token, cursor: first.nextCursor },
      storage,
    );
    if (second.status !== "GRANTED") throw new Error("expected access");
    expect(second.photos).toHaveLength(2);
    expect(second.nextCursor).toBeNull();
    expect(
      new Set([...first.photos, ...second.photos].map((p) => p.id)).size,
    ).toBe(GALLERY_PAGE_SIZE + 2);
  });

  it("never shows photos of another gallery through a cursor", async () => {
    const { token } = await unlockGallery(
      { slug: s.gallery.slug, pin: PIN },
      alice,
    );
    const result = await viewCustomerGallery(
      { slug: s.gallery.slug, token, cursor: s.otherPhoto.id },
      storage,
    );
    expect(JSON.stringify(result)).not.toContain(s.otherPhoto.id);
    expect(storage.presignedGets).not.toContain(s.otherPhoto.storageKey);
  });
});
