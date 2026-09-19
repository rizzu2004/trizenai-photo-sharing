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
  requestHeaders: new Headers(),
  cookiesSet: [] as {
    name: string;
    value: string;
    options: Record<string, unknown>;
  }[],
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

// Request headers and the outgoing cookie jar of a Server Action call.
vi.mock("next/headers", () => ({
  headers: async () => state.requestHeaders,
  cookies: async () => ({
    get: () => undefined,
    set: (name: string, value: string, options: Record<string, unknown>) => {
      state.cookiesSet.push({ name, value, options });
    },
  }),
}));

const { POST: signUploads } =
  await import("@/app/api/events/[eventId]/uploads/route");
const { POST: completeUploadsRoute } =
  await import("@/app/api/photos/complete/route");
const { createEventAction, updateEventAction } =
  await import("@/app/(app)/events/actions");
const { assignMemberAction, deletePhotoAction, removeMemberAction } =
  await import("@/app/(app)/events/[eventId]/actions");
const galleryActions =
  await import("@/app/(app)/events/[eventId]/gallery/actions");
const { unlockGalleryAction, lockGalleryAction } =
  await import("@/app/gallery/[slug]/actions");
const { createTeamMemberAction } = await import("@/app/(app)/team/actions");
const { FakeStorage: FakeStorageClass } = await import("@/server/storage/fake");
const { db } = await import("@/server/db");
const { viewCustomerGallery } =
  await import("@/server/services/customer-gallery");
const { UPLOAD_SIGN_RATE_LIMIT } = await import("@/server/services/uploads");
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
  state.requestHeaders = new Headers({ "x-forwarded-for": "203.0.113.50" });
  state.cookiesSet = [];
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

  it("answers request floods with 429 and Retry-After", async () => {
    state.user = s.member;
    const path = `/api/events/${s.event.id}/uploads`;
    const statuses = await Promise.all(
      Array.from(
        { length: UPLOAD_SIGN_RATE_LIMIT.max },
        async () =>
          (
            await signUploads(
              jsonRequest(path, { files: [] }),
              routeContext(s.event.id),
            )
          ).status,
      ),
    );
    expect(new Set(statuses)).toEqual(new Set([400]));

    const response = await signUploads(
      jsonRequest(path, oneJpeg),
      routeContext(s.event.id),
    );
    expect(response.status).toBe(429);
    expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await response.json()).toMatchObject({
      error: { code: "RATE_LIMITED" },
    });
    expect(await db.photo.count()).toBe(0);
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

describe("gallery Server Actions", () => {
  const everyAction = (eventId: string, photoId: string) => [
    () =>
      galleryActions.setPhotoSelectionAction({
        eventId,
        photoIds: [photoId],
        selected: true,
      }),
    () => galleryActions.selectAllPhotosAction({ eventId }),
    () => galleryActions.clearSelectionAction({ eventId }),
    () => galleryActions.setGalleryPinAction({ eventId }),
    () => galleryActions.setGalleryPinAction({ eventId, pin: "482917" }),
    () => galleryActions.publishGalleryAction({ eventId }),
    () => galleryActions.unpublishGalleryAction({ eventId }),
    () => galleryActions.updateGalleryTitleAction({ eventId, title: "Mine" }),
  ];

  it("return UNAUTHORIZED without a session", async () => {
    const photo = await factories.createPhoto(s.event.id, s.member.id);
    for (const run of everyAction(s.event.id, photo.id)) {
      expect(await run()).toMatchObject({
        ok: false,
        error: { code: "UNAUTHORIZED" },
      });
    }
  });

  it("forbid team members from selecting, setting PINs and publishing", async () => {
    const photo = await factories.createPhoto(s.event.id, s.member.id);
    state.user = s.member;
    for (const run of everyAction(s.event.id, photo.id)) {
      expect(await run()).toMatchObject({
        ok: false,
        error: { code: "FORBIDDEN" },
      });
    }
    expect(await db.gallery.count()).toBe(0);
  });

  it("hide the event from another workspace", async () => {
    const photo = await factories.createPhoto(s.event.id, s.member.id);
    state.user = s.adminB;
    for (const run of everyAction(s.event.id, photo.id)) {
      expect(await run()).toMatchObject({
        ok: false,
        error: { code: "NOT_FOUND" },
      });
    }
    expect(await db.gallery.count()).toBe(0);
  });

  it("let the owner select photos, set a PIN (shown once) and publish", async () => {
    const photo = await factories.createPhoto(s.event.id, s.member.id);
    state.user = s.adminA;

    expect(
      await galleryActions.publishGalleryAction({ eventId: s.event.id }),
    ).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
    expect(
      await galleryActions.setPhotoSelectionAction({
        eventId: s.event.id,
        photoIds: [photo.id],
        selected: true,
      }),
    ).toEqual({ ok: true, data: { selectedPhotoCount: 1 } });

    const pinResult = await galleryActions.setGalleryPinAction({
      eventId: s.event.id,
    });
    expect(pinResult).toMatchObject({
      ok: true,
      data: { pin: expect.stringMatching(/^\d{6}$/) },
    });
    expect(
      await galleryActions.setGalleryPinAction({
        eventId: s.event.id,
        pin: "123456",
      }),
    ).toMatchObject({
      ok: false,
      error: {
        code: "VALIDATION_ERROR",
        fieldErrors: { pin: expect.any(Array) },
      },
    });

    expect(
      await galleryActions.publishGalleryAction({ eventId: s.event.id }),
    ).toEqual({ ok: true, data: undefined });
    expect(
      (await db.gallery.findUniqueOrThrow({ where: { eventId: s.event.id } }))
        .status,
    ).toBe("PUBLISHED");
  });
});

describe("customer Server Actions", () => {
  const PIN = "482917";

  async function publishedGallery() {
    const photo = await factories.createPhoto(s.event.id, s.member.id);
    state.user = s.adminA;
    await galleryActions.setPhotoSelectionAction({
      eventId: s.event.id,
      photoIds: [photo.id],
      selected: true,
    });
    await galleryActions.setGalleryPinAction({ eventId: s.event.id, pin: PIN });
    await galleryActions.publishGalleryAction({ eventId: s.event.id });
    // Customers have no account.
    state.user = null;
    return db.gallery.findUniqueOrThrow({ where: { eventId: s.event.id } });
  }

  it("set a path-scoped, httpOnly access cookie only for the correct PIN", async () => {
    const gallery = await publishedGallery();

    expect(
      await unlockGalleryAction({ slug: gallery.slug, pin: "000001" }),
    ).toMatchObject({ ok: false, error: { code: "UNAUTHORIZED" } });
    expect(state.cookiesSet).toEqual([]);

    expect(await unlockGalleryAction({ slug: gallery.slug, pin: PIN })).toEqual(
      {
        ok: true,
        data: undefined,
      },
    );
    expect(state.cookiesSet).toHaveLength(1);
    const [cookie] = state.cookiesSet;
    expect(cookie).toMatchObject({
      // Plain http in tests; the __Secure- prefix and Secure flag apply on https.
      name: "gallery_access",
      options: {
        httpOnly: true,
        secure: false,
        sameSite: "lax",
        path: `/gallery/${gallery.slug}`,
        maxAge: 12 * 60 * 60,
      },
    });

    const view = await viewCustomerGallery(
      { slug: gallery.slug, token: cookie!.value },
      state.storage!,
    );
    expect(view.status).toBe("GRANTED");
  });

  it("limit PIN guesses per client address", async () => {
    const gallery = await publishedGallery();
    for (let i = 0; i < 5; i++) {
      await unlockGalleryAction({ slug: gallery.slug, pin: "000001" });
    }

    expect(
      await unlockGalleryAction({ slug: gallery.slug, pin: PIN }),
    ).toMatchObject({
      ok: false,
      error: {
        code: "RATE_LIMITED",
        message: expect.stringMatching(/Try again in/),
      },
    });
    expect(state.cookiesSet).toEqual([]);

    // A different address is not affected.
    state.requestHeaders = new Headers({ "x-forwarded-for": "198.51.100.7" });
    expect(
      await unlockGalleryAction({ slug: gallery.slug, pin: PIN }),
    ).toMatchObject({
      ok: true,
    });
  });

  it("reveal nothing for unpublished, unknown or malformed galleries", async () => {
    const gallery = await publishedGallery();
    state.user = s.adminA;
    await galleryActions.unpublishGalleryAction({ eventId: s.event.id });
    state.user = null;

    for (const input of [
      { slug: gallery.slug, pin: PIN },
      { slug: "doesNotExistButLooksFine", pin: PIN },
      { slug: "../../x", pin: PIN },
      null,
      "garbage",
    ]) {
      expect(await unlockGalleryAction(input)).toMatchObject({
        ok: false,
        error: { code: "NOT_FOUND", message: "This gallery is not available." },
      });
    }
    expect(state.cookiesSet).toEqual([]);
  });

  it("lock clears the cookie for that gallery's path only", async () => {
    const gallery = await publishedGallery();

    expect(await lockGalleryAction(gallery.slug)).toEqual({
      ok: true,
      data: undefined,
    });
    expect(state.cookiesSet).toEqual([
      {
        name: "gallery_access",
        value: "",
        options: expect.objectContaining({
          path: `/gallery/${gallery.slug}`,
          maxAge: 0,
        }),
      },
    ]);
    expect(await lockGalleryAction("../../x")).toMatchObject({
      ok: false,
      error: { code: "NOT_FOUND" },
    });
  });
});
