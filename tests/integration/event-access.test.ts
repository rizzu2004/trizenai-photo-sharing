import { beforeEach, describe, expect, it } from "vitest";
import { PhotoStatus } from "@/generated/prisma/enums";
import {
  assertCanManageEvent,
  assertCanUpload,
  assertCanViewEvent,
  getEventAccess,
  type Actor,
} from "@/server/authz/policies";
import { db } from "@/server/db";
import { ForbiddenError, NotFoundError } from "@/server/errors";
import { listAccessibleEvents } from "@/server/services/events";
import {
  assignToEvent,
  createAdmin,
  createEvent,
  createPhoto,
  createTeamMember,
} from "../helpers/factories";

/**
 * Two isolated workspaces:
 *   Admin A owns event A1 and A2; member M1 is assigned to A1; member M2 is unassigned.
 *   Admin B owns event B1.
 */
async function seedWorkspaces() {
  const adminA = await createAdmin("Admin A");
  const adminB = await createAdmin("Admin B");
  const memberAssigned = await createTeamMember(adminA.id, "Assigned member");
  const memberUnassigned = await createTeamMember(
    adminA.id,
    "Unassigned member",
  );
  const eventA1 = await createEvent(adminA.id, "A1");
  const eventA2 = await createEvent(adminA.id, "A2");
  const eventB1 = await createEvent(adminB.id, "B1");
  await assignToEvent(eventA1.id, memberAssigned.id);

  const actor = (user: { id: string; role: Actor["role"] }): Actor => ({
    id: user.id,
    role: user.role,
  });
  return {
    adminA: actor(adminA),
    adminB: actor(adminB),
    memberAssigned: actor(memberAssigned),
    memberUnassigned: actor(memberUnassigned),
    eventA1,
    eventA2,
    eventB1,
  };
}

let w: Awaited<ReturnType<typeof seedWorkspaces>>;

beforeEach(async () => {
  w = await seedWorkspaces();
});

describe("getEventAccess", () => {
  it("grants the owning admin OWNER access", async () => {
    expect(await getEventAccess(w.adminA, w.eventA1.id)).toBe("OWNER");
  });

  it("grants an assigned team member MEMBER access", async () => {
    expect(await getEventAccess(w.memberAssigned, w.eventA1.id)).toBe("MEMBER");
  });

  it("denies another admin", async () => {
    expect(await getEventAccess(w.adminB, w.eventA1.id)).toBeNull();
    expect(await getEventAccess(w.adminA, w.eventB1.id)).toBeNull();
  });

  it("denies a team member on events they are not assigned to", async () => {
    expect(await getEventAccess(w.memberUnassigned, w.eventA1.id)).toBeNull();
    expect(await getEventAccess(w.memberAssigned, w.eventA2.id)).toBeNull();
    expect(await getEventAccess(w.memberAssigned, w.eventB1.id)).toBeNull();
  });

  it("denies unknown and malformed event ids", async () => {
    expect(await getEventAccess(w.adminA, "does-not-exist")).toBeNull();
    expect(
      await getEventAccess(w.adminA, "'; DROP TABLE events; --"),
    ).toBeNull();
    expect(await getEventAccess(w.adminA, "")).toBeNull();
  });

  it("does not let an admin in through a membership row", async () => {
    await assignToEvent(w.eventB1.id, w.adminA.id);
    expect(await getEventAccess(w.adminA, w.eventB1.id)).toBeNull();
  });
});

describe("event assertions", () => {
  it("reports inaccessible events as 404, never 403", async () => {
    await expect(
      assertCanViewEvent(w.adminB, w.eventA1.id),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      assertCanManageEvent(w.adminB, w.eventA1.id),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      assertCanUpload(w.memberUnassigned, w.eventA1.id),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("allows owners and assigned members to upload", async () => {
    await expect(assertCanUpload(w.adminA, w.eventA1.id)).resolves.toBe(
      "OWNER",
    );
    await expect(assertCanUpload(w.memberAssigned, w.eventA1.id)).resolves.toBe(
      "MEMBER",
    );
  });

  it("forbids an assigned team member from managing the event", async () => {
    await expect(
      assertCanManageEvent(w.memberAssigned, w.eventA1.id),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      assertCanManageEvent(w.adminA, w.eventA1.id),
    ).resolves.toBeUndefined();
  });
});

describe("listAccessibleEvents", () => {
  it("shows an admin only the events they own, with team and photo counts", async () => {
    await createPhoto(w.eventA1.id, w.memberAssigned.id, PhotoStatus.UPLOADED);
    await createPhoto(w.eventA1.id, w.adminA.id, PhotoStatus.UPLOADED);
    await createPhoto(w.eventA1.id, w.memberAssigned.id, PhotoStatus.PENDING);

    const events = await listAccessibleEvents(w.adminA);

    expect(events.map((event) => event.name).sort()).toEqual(["A1", "A2"]);
    const a1 = events.find((event) => event.name === "A1");
    expect(a1).toMatchObject({ photoCount: 2, memberCount: 1 });
  });

  it("shows a team member only assigned events and counts only their own uploads", async () => {
    await createPhoto(w.eventA1.id, w.memberAssigned.id, PhotoStatus.UPLOADED);
    await createPhoto(w.eventA1.id, w.adminA.id, PhotoStatus.UPLOADED);

    const events = await listAccessibleEvents(w.memberAssigned);

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      name: "A1",
      photoCount: 1,
      memberCount: null,
    });
    expect(await listAccessibleEvents(w.memberUnassigned)).toEqual([]);
  });
});

describe("database integrity rules", () => {
  it("rejects a team member without a managing admin", async () => {
    await expect(
      db.user.create({
        data: {
          id: "orphan",
          name: "Orphan",
          email: "orphan@example.test",
          role: "TEAM_MEMBER",
        },
      }),
    ).rejects.toThrow();
  });

  it("rejects an admin that has a managing admin", async () => {
    await expect(
      db.user.create({
        data: {
          id: "nested-admin",
          name: "Nested",
          email: "nested@example.test",
          role: "ADMIN",
          managedById: w.adminA.id,
        },
      }),
    ).rejects.toThrow();
  });

  it("rejects selecting a photo from another event into a gallery", async () => {
    const gallery = await db.gallery.create({
      data: { eventId: w.eventA1.id, slug: "gallery-a1", title: "A1" },
    });
    const foreignPhoto = await createPhoto(w.eventB1.id, w.adminB.id);

    // Claiming the gallery's event: the (photo, event) pair does not exist.
    await expect(
      db.galleryPhoto.create({
        data: {
          galleryId: gallery.id,
          photoId: foreignPhoto.id,
          eventId: w.eventA1.id,
        },
      }),
    ).rejects.toThrow();
    // Claiming the photo's event: the (gallery, event) pair does not exist.
    await expect(
      db.galleryPhoto.create({
        data: {
          galleryId: gallery.id,
          photoId: foreignPhoto.id,
          eventId: w.eventB1.id,
        },
      }),
    ).rejects.toThrow();

    const ownPhoto = await createPhoto(w.eventA1.id, w.memberAssigned.id);
    await expect(
      db.galleryPhoto.create({
        data: {
          galleryId: gallery.id,
          photoId: ownPhoto.id,
          eventId: w.eventA1.id,
        },
      }),
    ).resolves.toBeTruthy();
  });

  it("rejects publishing a gallery without a PIN", async () => {
    await expect(
      db.gallery.create({
        data: {
          eventId: w.eventA1.id,
          slug: "no-pin",
          title: "No PIN",
          status: "PUBLISHED",
          publishedAt: new Date(),
        },
      }),
    ).rejects.toThrow();
  });

  it("rejects photos with a non-positive size", async () => {
    await expect(
      db.photo.create({
        data: {
          eventId: w.eventA1.id,
          uploadedById: w.adminA.id,
          originalFilename: "empty.jpg",
          storageKey: "events/x/photos/empty",
          contentType: "image/jpeg",
          sizeBytes: 0,
        },
      }),
    ).rejects.toThrow();
  });

  it("enables row-level security on every application table", async () => {
    const rows = await db.$queryRaw<
      { relname: string; relrowsecurity: boolean }[]
    >`
      SELECT c.relname, c.relrowsecurity
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'test' AND c.relkind = 'r'
    `;
    expect(rows.length).toBeGreaterThanOrEqual(12);
    expect(rows.filter((row) => !row.relrowsecurity)).toEqual([]);
  });
});
