import { beforeEach, describe, expect, it } from "vitest";
import { PhotoStatus } from "@/generated/prisma/enums";
import { db } from "@/server/db";
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@/server/errors";
import {
  createEvent,
  getEventDetail,
  updateEvent,
} from "@/server/services/events";
import {
  asActor,
  assignToEvent,
  createAdmin,
  createEvent as insertEvent,
  createPhoto,
  createTeamMember,
} from "../helpers/factories";

const validInput = {
  name: "Arjun & Priya Wedding",
  eventDate: "2026-09-20",
  description: "Reception at the lake house",
};

async function seed() {
  const adminA = await createAdmin("Admin A");
  const adminB = await createAdmin("Admin B");
  const member = await createTeamMember(adminA.id);
  const event = await insertEvent(adminA.id, "Existing event");
  await assignToEvent(event.id, member.id);
  return {
    adminA: asActor(adminA),
    adminB: asActor(adminB),
    member: asActor(member),
    event,
  };
}

let s: Awaited<ReturnType<typeof seed>>;
beforeEach(async () => {
  s = await seed();
});

describe("createEvent", () => {
  it("creates an event owned by the calling admin", async () => {
    const { id } = await createEvent(s.adminA, validInput);

    const event = await db.event.findUniqueOrThrow({ where: { id } });
    expect(event).toMatchObject({
      name: "Arjun & Priya Wedding",
      description: "Reception at the lake house",
      ownerId: s.adminA.id,
    });
    expect(event.eventDate?.toISOString()).toBe("2026-09-20T00:00:00.000Z");
  });

  it("forbids team members from creating events", async () => {
    await expect(createEvent(s.member, validInput)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect(await db.event.count()).toBe(1);
  });

  it("rejects invalid input and ignores an injected owner", async () => {
    await expect(
      createEvent(s.adminA, { ...validInput, name: "" }),
    ).rejects.toBeInstanceOf(ValidationError);

    const { id } = await createEvent(s.adminA, {
      ...validInput,
      ownerId: s.adminB.id,
    });
    expect((await db.event.findUniqueOrThrow({ where: { id } })).ownerId).toBe(
      s.adminA.id,
    );
  });
});

describe("updateEvent", () => {
  it("lets the owner update the event", async () => {
    await updateEvent(s.adminA, s.event.id, {
      name: "Renamed",
      eventDate: "",
      description: "",
    });
    expect(
      await db.event.findUniqueOrThrow({ where: { id: s.event.id } }),
    ).toMatchObject({ name: "Renamed", eventDate: null, description: null });
  });

  it("hides the event from another admin (404) and forbids the assigned member (403)", async () => {
    await expect(
      updateEvent(s.adminB, s.event.id, validInput),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      updateEvent(s.member, s.event.id, validInput),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(
      (await db.event.findUniqueOrThrow({ where: { id: s.event.id } })).name,
    ).toBe("Existing event");
  });

  it("checks authorization before validating input", async () => {
    await expect(
      updateEvent(s.adminB, s.event.id, { name: "" }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("getEventDetail", () => {
  it("scopes photo counts to what the actor may see", async () => {
    const otherMember = await createTeamMember(s.adminA.id);
    await assignToEvent(s.event.id, otherMember.id);
    await createPhoto(s.event.id, s.member.id);
    await createPhoto(s.event.id, otherMember.id);
    await createPhoto(s.event.id, s.member.id, PhotoStatus.PENDING);

    const ownerView = await getEventDetail(s.adminA, s.event.id);
    const memberView = await getEventDetail(s.member, s.event.id);

    expect(ownerView).toMatchObject({
      access: "OWNER",
      visiblePhotoCount: 2,
      memberCount: 2,
    });
    expect(memberView).toMatchObject({
      access: "MEMBER",
      visiblePhotoCount: 1,
      memberCount: null,
    });
  });

  it("returns 404 for events outside the actor's workspace or assignments", async () => {
    const unassigned = asActor(await createTeamMember(s.adminA.id));
    await expect(getEventDetail(s.adminB, s.event.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(getEventDetail(unassigned, s.event.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});
