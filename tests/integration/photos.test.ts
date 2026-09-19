import { beforeEach, describe, expect, it } from "vitest";
import { PhotoStatus } from "@/generated/prisma/enums";
import { db } from "@/server/db";
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@/server/errors";
import {
  deletePhoto,
  listEventPhotos,
  PHOTOS_PAGE_SIZE,
} from "@/server/services/photos";
import { FakeStorage } from "@/server/storage/fake";
import {
  asActor,
  assignToEvent,
  createAdmin,
  createEvent,
  createPhoto,
  createTeamMember,
  imageBytes,
} from "../helpers/factories";

async function seed() {
  const adminA = await createAdmin("Admin A");
  const adminB = await createAdmin("Admin B");
  const member = await createTeamMember(adminA.id, "Member One");
  const otherMember = await createTeamMember(adminA.id, "Member Two");
  const unassigned = await createTeamMember(adminA.id, "Unassigned");
  const event = await createEvent(adminA.id);
  await assignToEvent(event.id, member.id);
  await assignToEvent(event.id, otherMember.id);

  const memberPhoto = await createPhoto(event.id, member.id);
  const otherMemberPhoto = await createPhoto(event.id, otherMember.id);
  const adminPhoto = await createPhoto(event.id, adminA.id);
  await createPhoto(event.id, member.id, PhotoStatus.PENDING);
  await createPhoto(event.id, member.id, PhotoStatus.FAILED);

  return {
    adminA: asActor(adminA),
    adminB: asActor(adminB),
    member: asActor(member),
    otherMember: asActor(otherMember),
    unassigned: asActor(unassigned),
    event,
    memberPhoto,
    otherMemberPhoto,
    adminPhoto,
  };
}

let s: Awaited<ReturnType<typeof seed>>;
let storage: FakeStorage;

beforeEach(async () => {
  s = await seed();
  storage = new FakeStorage();
  for (const photo of [s.memberPhoto, s.otherMemberPhoto, s.adminPhoto]) {
    storage.simulateBrowserUpload(
      photo.storageKey,
      imageBytes.jpeg(),
      "image/jpeg",
    );
  }
});

describe("listEventPhotos", () => {
  it("shows the owner every uploaded photo (never pending or failed ones)", async () => {
    const page = await listEventPhotos(s.adminA, s.event.id, {}, storage);

    expect(page.scope).toBe("ALL");
    expect(page.photos.map((p) => p.id).sort()).toEqual(
      [s.memberPhoto.id, s.otherMemberPhoto.id, s.adminPhoto.id].sort(),
    );
    expect(page.photos.every((p) => p.canDelete)).toBe(true);
    expect(
      page.photos.find((p) => p.id === s.memberPhoto.id)?.uploaderName,
    ).toBe("Member One");
  });

  it("shows a team member only their own uploads", async () => {
    const page = await listEventPhotos(s.member, s.event.id, {}, storage);

    expect(page.scope).toBe("OWN");
    expect(page.photos.map((p) => p.id)).toEqual([s.memberPhoto.id]);
  });

  it("serves photos through short-lived presigned URLs, not storage keys", async () => {
    const page = await listEventPhotos(s.member, s.event.id, {}, storage);
    expect(page.photos[0]?.viewUrl).toMatch(
      /^https:\/\/fake-storage\.test\/get\//,
    );
    expect(page.photos[0]?.viewUrl).toContain("expires=3600");
    expect(page.photos[0]).not.toHaveProperty("storageKey");
  });

  it("returns 404 to another admin and to an unassigned member", async () => {
    await expect(
      listEventPhotos(s.adminB, s.event.id, {}, storage),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      listEventPhotos(s.unassigned, s.event.id, {}, storage),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it(`paginates ${PHOTOS_PAGE_SIZE} at a time with a cursor`, async () => {
    await db.photo.createMany({
      data: Array.from({ length: PHOTOS_PAGE_SIZE }, (_, i) => ({
        id: `page${i}`,
        eventId: s.event.id,
        uploadedById: s.adminA.id,
        originalFilename: `p${i}.jpg`,
        storageKey: `events/${s.event.id}/photos/page${i}`,
        contentType: "image/jpeg",
        sizeBytes: 10,
        status: PhotoStatus.UPLOADED,
        createdAt: new Date(Date.now() - i * 1000),
      })),
    });

    const first = await listEventPhotos(s.adminA, s.event.id, {}, storage);
    expect(first.photos).toHaveLength(PHOTOS_PAGE_SIZE);
    expect(first.nextCursor).not.toBeNull();

    const second = await listEventPhotos(
      s.adminA,
      s.event.id,
      { cursor: first.nextCursor },
      storage,
    );
    expect(second.photos).toHaveLength(3);
    expect(second.nextCursor).toBeNull();
    const ids = [...first.photos, ...second.photos].map((p) => p.id);
    expect(new Set(ids).size).toBe(PHOTOS_PAGE_SIZE + 3);
  });

  it("marks photos selected for the gallery and can list only those", async () => {
    const gallery = await db.gallery.create({
      data: {
        eventId: s.event.id,
        slug: "filter-test-gallery-slug",
        title: "G",
      },
    });
    await db.galleryPhoto.create({
      data: {
        galleryId: gallery.id,
        photoId: s.otherMemberPhoto.id,
        eventId: s.event.id,
      },
    });

    const all = await listEventPhotos(s.adminA, s.event.id, {}, storage);
    expect(all.photos.filter((p) => p.selected).map((p) => p.id)).toEqual([
      s.otherMemberPhoto.id,
    ]);

    const selected = await listEventPhotos(
      s.adminA,
      s.event.id,
      { filter: "selected" },
      storage,
    );
    expect(selected.photos.map((p) => p.id)).toEqual([s.otherMemberPhoto.id]);

    // A team member still only ever sees their own photos.
    const memberView = await listEventPhotos(
      s.member,
      s.event.id,
      { filter: "selected" },
      storage,
    );
    expect(memberView.photos).toEqual([]);
  });

  it("ignores a malformed cursor instead of failing", async () => {
    const page = await listEventPhotos(
      s.adminA,
      s.event.id,
      { cursor: "'; drop table photos; --" },
      storage,
    );
    expect(page.photos).toHaveLength(3);
  });
});

describe("deletePhoto", () => {
  it("lets the owner delete any photo: object first, then the row", async () => {
    await deletePhoto(s.adminA, s.otherMemberPhoto.id, storage);

    expect(storage.deletedKeys).toEqual([s.otherMemberPhoto.storageKey]);
    expect(
      await db.photo.findUnique({ where: { id: s.otherMemberPhoto.id } }),
    ).toBeNull();
  });

  it("lets a team member delete their own photo", async () => {
    await deletePhoto(s.member, s.memberPhoto.id, storage);
    expect(
      await db.photo.findUnique({ where: { id: s.memberPhoto.id } }),
    ).toBeNull();
  });

  it("hides another member's photo from a team member (404) and leaves it untouched", async () => {
    await expect(
      deletePhoto(s.member, s.otherMemberPhoto.id, storage),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      deletePhoto(s.member, s.adminPhoto.id, storage),
    ).rejects.toBeInstanceOf(NotFoundError);

    expect(storage.deletedKeys).toEqual([]);
    expect(await db.photo.count({ where: { status: "UPLOADED" } })).toBe(3);
  });

  it("forbids a team member from deleting their photo once it is in a gallery", async () => {
    const gallery = await db.gallery.create({
      data: { eventId: s.event.id, slug: "g1", title: "Gallery" },
    });
    await db.galleryPhoto.create({
      data: {
        galleryId: gallery.id,
        photoId: s.memberPhoto.id,
        eventId: s.event.id,
      },
    });

    await expect(
      deletePhoto(s.member, s.memberPhoto.id, storage),
    ).rejects.toBeInstanceOf(ForbiddenError);
    // The owner still can.
    await expect(
      deletePhoto(s.adminA, s.memberPhoto.id, storage),
    ).resolves.toEqual({ eventId: s.event.id });
  });

  it("returns 404 to other workspaces and unassigned members", async () => {
    await expect(
      deletePhoto(s.adminB, s.memberPhoto.id, storage),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      deletePhoto(s.unassigned, s.memberPhoto.id, storage),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(storage.deletedKeys).toEqual([]);
  });

  it("keeps the row when the object cannot be deleted, so nothing leaks", async () => {
    storage.failDeletes = true;

    await expect(
      deletePhoto(s.adminA, s.adminPhoto.id, storage),
    ).rejects.toThrow();
    expect(
      await db.photo.findUnique({ where: { id: s.adminPhoto.id } }),
    ).not.toBeNull();
  });

  it("rejects malformed and unknown ids", async () => {
    await expect(deletePhoto(s.adminA, "../x", storage)).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(
      deletePhoto(s.adminA, "doesnotexist", storage),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});
