import { beforeEach, describe, expect, it } from "vitest";
import { PhotoStatus } from "@/generated/prisma/enums";
import type { Actor } from "@/server/authz/policies";
import { db } from "@/server/db";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  RateLimitedError,
  ValidationError,
} from "@/server/errors";
import { verifyPin } from "@/server/gallery-access/pin";
import {
  clearPhotoSelection,
  getGalleryOverview,
  PIN_CHANGE_RATE_LIMIT,
  publishGallery,
  selectAllUploadedPhotos,
  setGalleryPin,
  setPhotoSelection,
  unpublishGallery,
  updateGalleryTitle,
} from "@/server/services/gallery";
import {
  asActor,
  assignToEvent,
  createAdmin,
  createEvent,
  createPhoto,
  createTeamMember,
} from "../helpers/factories";

async function seed() {
  const adminA = await createAdmin("Admin A");
  const adminB = await createAdmin("Admin B");
  const member = await createTeamMember(adminA.id, "Assigned");
  const unassigned = await createTeamMember(adminA.id, "Unassigned");
  const memberOfB = await createTeamMember(adminB.id, "B member");
  const event = await createEvent(adminA.id, "Arjun & Priya Wedding");
  const otherEvent = await createEvent(adminA.id, "Other event");
  const eventOfB = await createEvent(adminB.id, "B event");
  await assignToEvent(event.id, member.id);

  const uploaded = [
    await createPhoto(event.id, member.id),
    await createPhoto(event.id, member.id),
    await createPhoto(event.id, adminA.id),
  ];
  const pending = await createPhoto(event.id, member.id, PhotoStatus.PENDING);
  const failed = await createPhoto(event.id, member.id, PhotoStatus.FAILED);
  const otherEventPhoto = await createPhoto(otherEvent.id, adminA.id);
  const photoOfB = await createPhoto(eventOfB.id, adminB.id);

  return {
    adminA: asActor(adminA),
    adminB: asActor(adminB),
    member: asActor(member),
    unassigned: asActor(unassigned),
    memberOfB: asActor(memberOfB),
    event,
    otherEvent,
    uploaded,
    pending,
    failed,
    otherEventPhoto,
    photoOfB,
  };
}

let s: Awaited<ReturnType<typeof seed>>;

beforeEach(async () => {
  s = await seed();
});

const selectedIds = async (eventId: string) =>
  (
    await db.galleryPhoto.findMany({
      where: { eventId },
      select: { photoId: true },
    })
  )
    .map((row) => row.photoId)
    .sort();

describe("getGalleryOverview", () => {
  it("reports a gallery that has not been started, titled after the event", async () => {
    expect(await getGalleryOverview(s.adminA, s.event.id)).toEqual({
      state: "NOT_STARTED",
      slug: null,
      title: "Arjun & Priya Wedding",
      hasPin: false,
      publishedAt: null,
      uploadedPhotoCount: 3,
      selectedPhotoCount: 0,
    });
  });
});

describe("photo selection", () => {
  it("creates the draft gallery on first use with an unguessable share slug", async () => {
    await setPhotoSelection(s.adminA, {
      eventId: s.event.id,
      photoIds: [s.uploaded[0]!.id],
      selected: true,
    });

    const gallery = await db.gallery.findUniqueOrThrow({
      where: { eventId: s.event.id },
    });
    expect(gallery).toMatchObject({
      status: "DRAFT",
      title: "Arjun & Priya Wedding",
      pinHash: null,
      pinVersion: 0,
    });
    expect(gallery.slug).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect((await getGalleryOverview(s.adminA, s.event.id)).state).toBe(
      "DRAFT",
    );
  });

  it("selects only this event's successfully uploaded photos", async () => {
    const result = await setPhotoSelection(s.adminA, {
      eventId: s.event.id,
      photoIds: [
        s.uploaded[0]!.id,
        s.uploaded[1]!.id,
        s.pending.id,
        s.failed.id,
        s.otherEventPhoto.id,
        s.photoOfB.id,
        "doesnotexist",
      ],
      selected: true,
    });

    expect(result).toEqual({ selectedPhotoCount: 2 });
    expect(await selectedIds(s.event.id)).toEqual(
      [s.uploaded[0]!.id, s.uploaded[1]!.id].sort(),
    );
    expect(await db.galleryPhoto.count()).toBe(2);
  });

  it("is idempotent and can remove photos again", async () => {
    const photoIds = [s.uploaded[0]!.id, s.uploaded[1]!.id];
    await setPhotoSelection(s.adminA, {
      eventId: s.event.id,
      photoIds,
      selected: true,
    });
    await setPhotoSelection(s.adminA, {
      eventId: s.event.id,
      photoIds,
      selected: true,
    });

    const result = await setPhotoSelection(s.adminA, {
      eventId: s.event.id,
      photoIds: [s.uploaded[0]!.id],
      selected: false,
    });

    expect(result).toEqual({ selectedPhotoCount: 1 });
    expect(await selectedIds(s.event.id)).toEqual([s.uploaded[1]!.id]);
  });

  it("does not create a gallery just to remove photos", async () => {
    await expect(
      setPhotoSelection(s.adminA, {
        eventId: s.event.id,
        photoIds: [s.uploaded[0]!.id],
        selected: false,
      }),
    ).resolves.toEqual({ selectedPhotoCount: 0 });
    expect(await db.gallery.count()).toBe(0);
  });

  it("selects all uploaded photos at once, and clears them", async () => {
    await expect(
      selectAllUploadedPhotos(s.adminA, { eventId: s.event.id }),
    ).resolves.toEqual({
      selectedPhotoCount: 3,
    });
    await expect(
      selectAllUploadedPhotos(s.adminA, { eventId: s.event.id }),
    ).resolves.toEqual({
      selectedPhotoCount: 3,
    });
    expect(await selectedIds(s.event.id)).toEqual(
      s.uploaded.map((p) => p.id).sort(),
    );

    await expect(
      clearPhotoSelection(s.adminA, { eventId: s.event.id }),
    ).resolves.toEqual({
      selectedPhotoCount: 0,
    });
    expect(await db.galleryPhoto.count()).toBe(0);
  });

  it("validates input", async () => {
    await expect(
      setPhotoSelection(s.adminA, {
        eventId: "../x",
        photoIds: ["a"],
        selected: true,
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      setPhotoSelection(s.adminA, {
        eventId: s.event.id,
        photoIds: [],
        selected: true,
      }),
    ).rejects.toBeInstanceOf(ValidationError);
  });
});

describe("gallery PIN", () => {
  it("generates a random PIN, stores only its hash and bumps the PIN version", async () => {
    const { pin } = await setGalleryPin(s.adminA, { eventId: s.event.id });

    expect(pin).toMatch(/^\d{6}$/);
    const gallery = await db.gallery.findUniqueOrThrow({
      where: { eventId: s.event.id },
    });
    expect(gallery.pinVersion).toBe(1);
    expect(gallery.pinHash).not.toContain(pin);
    expect(await verifyPin(pin, gallery.pinHash!)).toBe(true);
    expect((await getGalleryOverview(s.adminA, s.event.id)).hasPin).toBe(true);
  });

  it("replaces the PIN on reset, so the old one stops working", async () => {
    const first = await setGalleryPin(s.adminA, {
      eventId: s.event.id,
      pin: "482917",
    });
    const second = await setGalleryPin(s.adminA, {
      eventId: s.event.id,
      pin: "135790",
    });

    expect([first.pin, second.pin]).toEqual(["482917", "135790"]);
    const gallery = await db.gallery.findUniqueOrThrow({
      where: { eventId: s.event.id },
    });
    expect(gallery.pinVersion).toBe(2);
    expect(await verifyPin("482917", gallery.pinHash!)).toBe(false);
    expect(await verifyPin("135790", gallery.pinHash!)).toBe(true);
  });

  it("rejects weak or malformed PINs and changes nothing", async () => {
    for (const pin of ["123456", "000000", "12345", "abcdef"]) {
      await expect(
        setGalleryPin(s.adminA, { eventId: s.event.id, pin }),
      ).rejects.toBeInstanceOf(ValidationError);
    }
    expect(await db.gallery.count()).toBe(0);
  });

  it(`limits each admin to ${PIN_CHANGE_RATE_LIMIT.max} PIN changes per window`, async () => {
    await setGalleryPin(s.adminA, { eventId: s.event.id, pin: "482917" });
    await db.accessRateLimit.update({
      where: { key: `pin-change:${s.adminA.id}` },
      data: { count: PIN_CHANGE_RATE_LIMIT.max },
    });

    await expect(
      setGalleryPin(s.adminA, { eventId: s.event.id }),
    ).rejects.toBeInstanceOf(RateLimitedError);
    const gallery = await db.gallery.findUniqueOrThrow({
      where: { eventId: s.event.id },
    });
    expect(gallery.pinVersion).toBe(1);
    expect(await verifyPin("482917", gallery.pinHash!)).toBe(true);
  });
});

describe("publishing", () => {
  it("requires at least one selected photo", async () => {
    await setGalleryPin(s.adminA, { eventId: s.event.id, pin: "482917" });
    await expect(
      publishGallery(s.adminA, { eventId: s.event.id }),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("does not count pending or failed photos as selected", async () => {
    await setGalleryPin(s.adminA, { eventId: s.event.id, pin: "482917" });
    const gallery = await db.gallery.findUniqueOrThrow({
      where: { eventId: s.event.id },
    });
    // Even if such rows existed, they would not make a gallery publishable.
    await db.galleryPhoto.createMany({
      data: [s.pending, s.failed].map((photo) => ({
        galleryId: gallery.id,
        photoId: photo.id,
        eventId: s.event.id,
      })),
    });
    await expect(
      publishGallery(s.adminA, { eventId: s.event.id }),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("requires a PIN", async () => {
    await selectAllUploadedPhotos(s.adminA, { eventId: s.event.id });
    await expect(
      publishGallery(s.adminA, { eventId: s.event.id }),
    ).rejects.toThrow("Set a PIN before publishing the gallery.");
    expect(
      (await db.gallery.findUniqueOrThrow({ where: { eventId: s.event.id } }))
        .status,
    ).toBe("DRAFT");
  });

  it("publishes, keeps the publish time when repeated, and unpublishes", async () => {
    await selectAllUploadedPhotos(s.adminA, { eventId: s.event.id });
    await setGalleryPin(s.adminA, { eventId: s.event.id });

    await publishGallery(s.adminA, { eventId: s.event.id });
    const published = await getGalleryOverview(s.adminA, s.event.id);
    expect(published).toMatchObject({
      state: "PUBLISHED",
      selectedPhotoCount: 3,
    });
    expect(published.publishedAt).toBeInstanceOf(Date);

    await publishGallery(s.adminA, { eventId: s.event.id });
    expect(
      (await getGalleryOverview(s.adminA, s.event.id)).publishedAt,
    ).toEqual(published.publishedAt);

    await unpublishGallery(s.adminA, { eventId: s.event.id });
    expect(await getGalleryOverview(s.adminA, s.event.id)).toMatchObject({
      state: "DRAFT",
      publishedAt: null,
    });
  });

  it("updates the title with validation", async () => {
    await updateGalleryTitle(s.adminA, {
      eventId: s.event.id,
      title: "  Wedding highlights ",
    });
    expect((await getGalleryOverview(s.adminA, s.event.id)).title).toBe(
      "Wedding highlights",
    );
    await expect(
      updateGalleryTitle(s.adminA, { eventId: s.event.id, title: "x" }),
    ).rejects.toBeInstanceOf(ValidationError);
  });
});

describe("authorization", () => {
  const operations = (
    eventId: string,
    photoId: string,
  ): ((actor: Actor) => Promise<unknown>)[] => [
    (actor) => getGalleryOverview(actor, eventId),
    (actor) =>
      setPhotoSelection(actor, {
        eventId,
        photoIds: [photoId],
        selected: true,
      }),
    (actor) =>
      setPhotoSelection(actor, {
        eventId,
        photoIds: [photoId],
        selected: false,
      }),
    (actor) => selectAllUploadedPhotos(actor, { eventId }),
    (actor) => clearPhotoSelection(actor, { eventId }),
    (actor) => setGalleryPin(actor, { eventId, pin: "482917" }),
    (actor) => setGalleryPin(actor, { eventId }),
    (actor) => publishGallery(actor, { eventId }),
    (actor) => unpublishGallery(actor, { eventId }),
    (actor) => updateGalleryTitle(actor, { eventId, title: "Hacked" }),
  ];

  async function publishForReal() {
    await selectAllUploadedPhotos(s.adminA, { eventId: s.event.id });
    await setGalleryPin(s.adminA, { eventId: s.event.id, pin: "482917" });
    await publishGallery(s.adminA, { eventId: s.event.id });
    return db.gallery.findUniqueOrThrow({ where: { eventId: s.event.id } });
  }

  it("forbids an assigned team member from every gallery operation (403) and changes nothing", async () => {
    const before = await publishForReal();

    for (const run of operations(s.event.id, s.uploaded[0]!.id)) {
      await expect(run(s.member)).rejects.toBeInstanceOf(ForbiddenError);
    }

    const after = await db.gallery.findUniqueOrThrow({
      where: { eventId: s.event.id },
    });
    expect(after).toEqual(before);
    expect(await db.galleryPhoto.count()).toBe(3);
  });

  it("hides the event from other workspaces and unassigned members (404)", async () => {
    await publishForReal();

    for (const actor of [s.adminB, s.unassigned, s.memberOfB]) {
      for (const run of operations(s.event.id, s.uploaded[0]!.id)) {
        await expect(run(actor)).rejects.toBeInstanceOf(NotFoundError);
      }
    }
    expect(
      (await db.gallery.findUniqueOrThrow({ where: { eventId: s.event.id } }))
        .status,
    ).toBe("PUBLISHED");
  });

  it("does not let an admin select their own photo into another admin's gallery", async () => {
    await expect(
      setPhotoSelection(s.adminB, {
        eventId: s.event.id,
        photoIds: [s.photoOfB.id],
        selected: true,
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
    // Nor another event's photo into their own event's gallery.
    await setPhotoSelection(s.adminA, {
      eventId: s.event.id,
      photoIds: [s.otherEventPhoto.id],
      selected: true,
    });
    expect(await db.galleryPhoto.count()).toBe(0);
  });
});
