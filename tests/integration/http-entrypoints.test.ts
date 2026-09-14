import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/server/auth/session";
import type { FakeStorage } from "@/server/storage/fake";

// Entry points (Route Handlers and Server Actions) run against the real test
// database. Only the session lookup and object storage are replaced: the
// session because there is no browser cookie here, storage so that no test
// ever touches the real bucket.
const state = vi.hoisted(() => ({
  user: null as SessionUser | null,
  storage: null as FakeStorage | null,
}));

vi.mock("@/server/auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/auth/session")>();
  const { UnauthorizedError } = await import("@/server/errors");
  return {
    ...actual,
    requireApiUser: async () => {
      if (!state.user) throw new UnauthorizedError();
      return state.user;
    },
  };
});

vi.mock("@/server/storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/storage")>();
  return {
    ...actual,
    getStorage: () => {
      if (!state.storage) throw new Error("Test storage not initialised");
      return state.storage;
    },
  };
});

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { POST: signUploads } =
  await import("@/app/api/events/[eventId]/uploads/route");
const { POST: completeUploadsRoute } =
  await import("@/app/api/photos/complete/route");
const { createEventAction, updateEventAction } =
  await import("@/app/(app)/events/actions");
const { assignMemberAction, deletePhotoAction, removeMemberAction } =
  await import("@/app/(app)/events/[eventId]/actions");
const { createTeamMemberAction } = await import("@/app/(app)/team/actions");
const { FakeStorage: FakeStorageClass } = await import("@/server/storage/fake");
const { db } = await import("@/server/db");
const factories = await import("../helpers/factories");

const APP_ORIGIN = "http://localhost:3000";

function sessionUser(user: {
  id: string;
  name: string;
  email: string;
  role: SessionUser["role"];
  managedById: string | null;
}): SessionUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    managedById: user.managedById,
  };
}

function jsonRequest(
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
): Request {
  return new Request(`${APP_ORIGIN}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: APP_ORIGIN,
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const routeContext = (eventId: string) => ({
  params: Promise.resolve({ eventId }),
});

async function seed() {
  const adminA = await factories.createAdmin("Admin A");
  const adminB = await factories.createAdmin("Admin B");
  const member = await factories.createTeamMember(adminA.id, "Member");
  const otherMember = await factories.createTeamMember(adminA.id, "Other");
  const memberOfB = await factories.createTeamMember(adminB.id, "B member");
  const event = await factories.createEvent(adminA.id, "Event A");
  await factories.assignToEvent(event.id, member.id);
  await factories.assignToEvent(event.id, otherMember.id);
  return {
    adminA: sessionUser(adminA),
    adminB: sessionUser(adminB),
    member: sessionUser(member),
    otherMember: sessionUser(otherMember),
    memberOfB: sessionUser(memberOfB),
    event,
  };
}

let s: Awaited<ReturnType<typeof seed>>;

beforeEach(async () => {
  s = await seed();
  state.user = null;
  state.storage = new FakeStorageClass();
});

const oneJpeg = {
  files: [{ filename: "a.jpg", contentType: "image/jpeg", size: 64 }],
};

describe("POST /api/events/[eventId]/uploads", () => {
  it("requires a session (401)", async () => {
    const response = await signUploads(
      jsonRequest(`/api/events/${s.event.id}/uploads`, oneJpeg),
      routeContext(s.event.id),
    );
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({
      error: { code: "UNAUTHORIZED" },
    });
  });

  it.each([
    ["a foreign origin", { origin: "https://evil.example" }],
    ["no origin", { origin: "" }],
  ])("rejects requests from %s (403)", async (_, headers) => {
    state.user = s.member;
    const response = await signUploads(
      jsonRequest(`/api/events/${s.event.id}/uploads`, oneJpeg, headers),
      routeContext(s.event.id),
    );
    expect(response.status).toBe(403);
    expect(await db.photo.count()).toBe(0);
  });

  it("rejects non-JSON, malformed and oversized bodies (400)", async () => {
    state.user = s.member;
    const path = `/api/events/${s.event.id}/uploads`;

    const formPost = await signUploads(
      jsonRequest(path, "files=1", {
        "content-type": "application/x-www-form-urlencoded",
      }),
      routeContext(s.event.id),
    );
    const brokenJson = await signUploads(
      jsonRequest(path, "{not json"),
      routeContext(s.event.id),
    );
    const huge = await signUploads(
      jsonRequest(path, { padding: "x".repeat(70_000) }),
      routeContext(s.event.id),
    );

    expect([formPost.status, brokenJson.status, huge.status]).toEqual([
      400, 400, 400,
    ]);
    expect(await db.photo.count()).toBe(0);
  });

  it("hides the event from an unassigned member and another workspace (404)", async () => {
    for (const user of [s.adminB, s.memberOfB]) {
      state.user = user;
      const response = await signUploads(
        jsonRequest(`/api/events/${s.event.id}/uploads`, oneJpeg),
        routeContext(s.event.id),
      );
      expect(response.status).toBe(404);
    }
    expect(await db.photo.count()).toBe(0);
  });

  it("returns field errors for invalid files (400)", async () => {
    state.user = s.member;
    const response = await signUploads(
      jsonRequest(`/api/events/${s.event.id}/uploads`, {
        files: [{ filename: "a.gif", contentType: "image/gif", size: 64 }],
      }),
      routeContext(s.event.id),
    );
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error.code).toBe("VALIDATION_ERROR");
    expect(Object.keys(body.error.fieldErrors)).toContain(
      "files.0.contentType",
    );
  });

  it("signs uploads for an assigned member, never cacheable (201)", async () => {
    state.user = s.member;
    const response = await signUploads(
      jsonRequest(`/api/events/${s.event.id}/uploads`, oneJpeg),
      routeContext(s.event.id),
    );

    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const body = await response.json();
    expect(body.uploads).toHaveLength(1);
    expect(body.uploads[0].uploadUrl).toMatch(/^https:\/\/fake-storage\.test/);
  });
});

describe("POST /api/photos/complete", () => {
  async function signAsMember() {
    state.user = s.member;
    const response = await signUploads(
      jsonRequest(`/api/events/${s.event.id}/uploads`, oneJpeg),
      routeContext(s.event.id),
    );
    const { uploads } = (await response.json()) as {
      uploads: { photoId: string }[];
    };
    return uploads[0]!.photoId;
  }

  it("verifies and completes the caller's upload", async () => {
    const photoId = await signAsMember();
    state.storage!.simulateBrowserUpload(
      `events/${s.event.id}/photos/${photoId}`,
      factories.imageBytes.jpeg(64),
      "image/jpeg",
    );

    const response = await completeUploadsRoute(
      jsonRequest("/api/photos/complete", { photoIds: [photoId] }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      results: [{ photoId, status: "UPLOADED" }],
    });
  });

  it("does not let another user complete it (404), nor anonymous callers (401)", async () => {
    const photoId = await signAsMember();

    state.user = null;
    expect(
      (
        await completeUploadsRoute(
          jsonRequest("/api/photos/complete", { photoIds: [photoId] }),
        )
      ).status,
    ).toBe(401);

    state.user = s.otherMember;
    expect(
      (
        await completeUploadsRoute(
          jsonRequest("/api/photos/complete", { photoIds: [photoId] }),
        )
      ).status,
    ).toBe(404);
  });
});

describe("Server Actions", () => {
  const eventInput = { name: "New event", eventDate: "", description: "" };

  it("return UNAUTHORIZED without a session", async () => {
    expect(await createEventAction(eventInput)).toMatchObject({
      ok: false,
      error: { code: "UNAUTHORIZED" },
    });
    expect(await deletePhotoAction("anything")).toMatchObject({
      ok: false,
      error: { code: "UNAUTHORIZED" },
    });
  });

  it("forbid team members from admin actions", async () => {
    state.user = s.member;
    expect(await createEventAction(eventInput)).toMatchObject({
      ok: false,
      error: { code: "FORBIDDEN" },
    });
    expect(
      await createTeamMemberAction({
        name: "Sneaky",
        email: "sneaky@example.test",
        password: "long-enough-password",
      }),
    ).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
    expect(await updateEventAction(s.event.id, eventInput)).toMatchObject({
      ok: false,
      error: { code: "FORBIDDEN" },
    });
    expect(
      await assignMemberAction({
        eventId: s.event.id,
        userId: s.otherMember.id,
      }),
    ).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
  });

  it("keep workspaces isolated", async () => {
    state.user = s.adminB;
    expect(await updateEventAction(s.event.id, eventInput)).toMatchObject({
      ok: false,
      error: { code: "NOT_FOUND" },
    });
    expect(
      await removeMemberAction({ eventId: s.event.id, userId: s.member.id }),
    ).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });

    state.user = s.adminA;
    expect(
      await assignMemberAction({ eventId: s.event.id, userId: s.memberOfB.id }),
    ).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
  });

  it("let a team member delete only their own photos", async () => {
    const mine = await factories.createPhoto(s.event.id, s.member.id);
    const theirs = await factories.createPhoto(s.event.id, s.otherMember.id);
    state.user = s.member;

    expect(await deletePhotoAction(theirs.id)).toMatchObject({
      ok: false,
      error: { code: "NOT_FOUND" },
    });
    expect(await deletePhotoAction(mine.id)).toEqual({
      ok: true,
      data: undefined,
    });
    expect(
      await db.photo.findUnique({ where: { id: theirs.id } }),
    ).not.toBeNull();
    expect(await db.photo.findUnique({ where: { id: mine.id } })).toBeNull();
  });

  it("succeed for the owning admin and validate input", async () => {
    state.user = s.adminA;
    const created = await createEventAction(eventInput);
    expect(created).toMatchObject({
      ok: true,
      data: { id: expect.any(String) },
    });

    expect(await createEventAction({ name: "" })).toMatchObject({
      ok: false,
      error: { code: "VALIDATION_ERROR" },
    });
    expect(await updateEventAction("../bad", eventInput)).toMatchObject({
      ok: false,
      error: { code: "VALIDATION_ERROR" },
    });
  });

  it("never leak unexpected error details", async () => {
    state.user = s.adminA;
    state.storage!.failDeletes = true;
    const photo = await factories.createPhoto(s.event.id, s.adminA.id);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await deletePhotoAction(photo.id);

    expect(result).toEqual({
      ok: false,
      error: {
        code: "INTERNAL_ERROR",
        message: "Something went wrong. Please try again.",
      },
    });
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});
