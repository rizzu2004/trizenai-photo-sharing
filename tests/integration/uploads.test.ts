import { beforeEach, describe, expect, it } from "vitest";
import { PhotoStatus } from "@/generated/prisma/enums";
import { MAX_UPLOAD_BYTES } from "@/lib/validation/upload";
import { db } from "@/server/db";
import {
  ConflictError,
  NotFoundError,
  RateLimitedError,
  ValidationError,
} from "@/server/errors";
import {
  MAX_PENDING_UPLOADS_PER_USER,
  MAX_PHOTOS_PER_EVENT,
  STORAGE_BUDGET_BYTES,
} from "@/server/services/storage-quota";
import {
  completeUploads,
  createUploadBatch,
  UPLOAD_COMPLETE_RATE_LIMIT,
  UPLOAD_SIGN_RATE_LIMIT,
} from "@/server/services/uploads";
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

const jpegFile = (size = 64) => ({
  filename: "IMG_0001.jpg",
  contentType: "image/jpeg",
  size,
});

async function seed() {
  const adminA = await createAdmin("Admin A");
  const adminB = await createAdmin("Admin B");
  const member = await createTeamMember(adminA.id, "Assigned");
  const otherMember = await createTeamMember(adminA.id, "Also assigned");
  const unassigned = await createTeamMember(adminA.id, "Unassigned");
  const event = await createEvent(adminA.id);
  await assignToEvent(event.id, member.id);
  await assignToEvent(event.id, otherMember.id);
  return {
    adminA: asActor(adminA),
    adminB: asActor(adminB),
    member: asActor(member),
    otherMember: asActor(otherMember),
    unassigned: asActor(unassigned),
    event,
  };
}

let s: Awaited<ReturnType<typeof seed>>;
let storage: FakeStorage;

beforeEach(async () => {
  s = await seed();
  storage = new FakeStorage();
});

/** Signs a batch and plays the browser's PUT for each file. */
async function signAndUpload(
  actor = s.member,
  bodies: Uint8Array[] = [imageBytes.jpeg()],
) {
  const { uploads } = await createUploadBatch(
    actor,
    s.event.id,
    { files: bodies.map((body) => jpegFile(body.length)) },
    storage,
  );
  uploads.forEach((upload, index) =>
    storage.simulateBrowserUpload(
      `events/${s.event.id}/photos/${upload.photoId}`,
      bodies[index]!,
      "image/jpeg",
    ),
  );
  return uploads;
}

describe("createUploadBatch", () => {
  it("reserves pending photos and signs URLs locked to each file's type and size", async () => {
    const { uploads } = await createUploadBatch(
      s.member,
      s.event.id,
      {
        files: [
          jpegFile(1000),
          { filename: "../../evil.png", contentType: "image/png", size: 2000 },
        ],
      },
      storage,
    );

    expect(uploads).toHaveLength(2);
    const photos = await db.photo.findMany({
      where: { eventId: s.event.id },
      orderBy: { sizeBytes: "asc" },
    });
    expect(photos.map((p) => [p.status, p.sizeBytes, p.uploadedById])).toEqual([
      ["PENDING", 1000, s.member.id],
      ["PENDING", 2000, s.member.id],
    ]);
    expect(photos[1]?.originalFilename).toBe("evil.png");
    for (const photo of photos) {
      expect(photo.storageKey).toBe(`events/${s.event.id}/photos/${photo.id}`);
    }
    expect(storage.presignedPuts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          contentType: "image/jpeg",
          contentLength: 1000,
        }),
        expect.objectContaining({
          contentType: "image/png",
          contentLength: 2000,
        }),
      ]),
    );
  });

  it("lets the owning admin upload too", async () => {
    await expect(
      createUploadBatch(s.adminA, s.event.id, { files: [jpegFile()] }, storage),
    ).resolves.toMatchObject({ uploads: [expect.any(Object)] });
  });

  it("returns 404 for an unassigned member or another admin, and creates nothing", async () => {
    await expect(
      createUploadBatch(
        s.unassigned,
        s.event.id,
        { files: [jpegFile()] },
        storage,
      ),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      createUploadBatch(s.adminB, s.event.id, { files: [jpegFile()] }, storage),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(await db.photo.count()).toBe(0);
    expect(storage.presignedPuts).toHaveLength(0);
  });

  it.each([
    ["an oversized file", [jpegFile(MAX_UPLOAD_BYTES + 1)]],
    ["an unsupported type", [{ ...jpegFile(), contentType: "image/gif" }]],
    ["an SVG", [{ ...jpegFile(), contentType: "image/svg+xml" }]],
    ["an empty file", [jpegFile(0)]],
    ["too many files", Array.from({ length: 51 }, () => jpegFile())],
    ["no files", []],
  ])("rejects %s without reserving anything", async (_, files) => {
    await expect(
      createUploadBatch(s.member, s.event.id, { files }, storage),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(await db.photo.count()).toBe(0);
  });

  it("refuses a batch that would exceed the 5 GB storage budget", async () => {
    // Existing reservations just under the budget (any status counts).
    const perPhoto = MAX_UPLOAD_BYTES;
    const photosNeeded = Math.floor(STORAGE_BUDGET_BYTES / perPhoto);
    await db.photo.createMany({
      data: Array.from({ length: photosNeeded }, (_, i) => ({
        id: `budget${i}`,
        eventId: s.event.id,
        uploadedById: s.adminA.id,
        originalFilename: "big.jpg",
        storageKey: `events/${s.event.id}/photos/budget${i}`,
        contentType: "image/jpeg",
        sizeBytes: perPhoto,
        status: i % 2 ? PhotoStatus.UPLOADED : PhotoStatus.FAILED,
      })),
    });
    const remaining = STORAGE_BUDGET_BYTES - photosNeeded * perPhoto;

    await expect(
      createUploadBatch(
        s.member,
        s.event.id,
        { files: [jpegFile(remaining + 1)] },
        storage,
      ),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(await db.photo.count({ where: { uploadedById: s.member.id } })).toBe(
      0,
    );

    // Exactly filling the budget is allowed.
    await expect(
      createUploadBatch(
        s.member,
        s.event.id,
        { files: [jpegFile(remaining)] },
        storage,
      ),
    ).resolves.toBeDefined();
  });

  it(`caps an event at ${MAX_PHOTOS_PER_EVENT} photos`, async () => {
    await db.photo.createMany({
      data: Array.from({ length: MAX_PHOTOS_PER_EVENT - 1 }, (_, i) => ({
        id: `cap${i}`,
        eventId: s.event.id,
        uploadedById: s.adminA.id,
        originalFilename: "a.jpg",
        storageKey: `events/${s.event.id}/photos/cap${i}`,
        contentType: "image/jpeg",
        sizeBytes: 10,
        status: PhotoStatus.UPLOADED,
      })),
    });

    await expect(
      createUploadBatch(
        s.member,
        s.event.id,
        { files: [jpegFile(), jpegFile()] },
        storage,
      ),
    ).rejects.toBeInstanceOf(ConflictError);
    await expect(
      createUploadBatch(s.member, s.event.id, { files: [jpegFile()] }, storage),
    ).resolves.toBeDefined();
  });

  it(`caps one user's unfinished uploads at ${MAX_PENDING_UPLOADS_PER_USER}`, async () => {
    const batch = { files: Array.from({ length: 50 }, () => jpegFile()) };
    await createUploadBatch(s.member, s.event.id, batch, storage);
    await createUploadBatch(s.member, s.event.id, batch, storage);

    await expect(
      createUploadBatch(s.member, s.event.id, { files: [jpegFile()] }, storage),
    ).rejects.toBeInstanceOf(ConflictError);
    // Other users are unaffected.
    await expect(
      createUploadBatch(
        s.otherMember,
        s.event.id,
        { files: [jpegFile()] },
        storage,
      ),
    ).resolves.toBeDefined();
  });

  it("does not let concurrent batches overshoot the budget", async () => {
    const perPhoto = MAX_UPLOAD_BYTES;
    const count = Math.floor(STORAGE_BUDGET_BYTES / perPhoto) - 1;
    await db.photo.createMany({
      data: Array.from({ length: count }, (_, i) => ({
        id: `race${i}`,
        eventId: s.event.id,
        uploadedById: s.adminA.id,
        originalFilename: "big.jpg",
        storageKey: `events/${s.event.id}/photos/race${i}`,
        contentType: "image/jpeg",
        sizeBytes: perPhoto,
        status: PhotoStatus.UPLOADED,
      })),
    });
    const remaining = STORAGE_BUDGET_BYTES - count * perPhoto;
    // Each batch fits alone; together they would not.
    const size = Math.ceil(remaining / 2) + 1;

    const outcomes = await Promise.allSettled([
      createUploadBatch(
        s.member,
        s.event.id,
        { files: [jpegFile(size)] },
        storage,
      ),
      createUploadBatch(
        s.otherMember,
        s.event.id,
        { files: [jpegFile(size)] },
        storage,
      ),
    ]);

    expect(outcomes.filter((o) => o.status === "fulfilled")).toHaveLength(1);
    const reserved = await db.photo.aggregate({ _sum: { sizeBytes: true } });
    expect(reserved._sum.sizeBytes).toBeLessThanOrEqual(STORAGE_BUDGET_BYTES);
  });
});

describe("completeUploads", () => {
  it("marks verified uploads as UPLOADED", async () => {
    const uploads = await signAndUpload(s.member, [
      imageBytes.jpeg(100),
      imageBytes.jpeg(200),
    ]);

    const { results } = await completeUploads(
      s.member,
      { photoIds: uploads.map((u) => u.photoId) },
      storage,
    );

    expect(results.map((r) => r.status)).toEqual(["UPLOADED", "UPLOADED"]);
    const photos = await db.photo.findMany();
    expect(photos.every((p) => p.status === "UPLOADED" && p.uploadedAt)).toBe(
      true,
    );
  });

  it("rejects an upload that never reached storage and releases its reservation", async () => {
    const { uploads } = await createUploadBatch(
      s.member,
      s.event.id,
      { files: [jpegFile(100)] },
      storage,
    );

    const { results } = await completeUploads(
      s.member,
      { photoIds: [uploads[0]!.photoId] },
      storage,
    );

    expect(results[0]).toMatchObject({ status: "FAILED" });
    expect(await db.photo.count()).toBe(0);
  });

  it.each([
    [
      "spoofed content (HTML named .jpg)",
      imageBytes.html(100),
      "image/jpeg",
      100,
    ],
    ["a PNG declared as JPEG", imageBytes.png(100), "image/jpeg", 100],
    [
      "a size different from the declared size",
      imageBytes.jpeg(150),
      "image/jpeg",
      100,
    ],
    [
      "a stored content type that differs",
      imageBytes.jpeg(100),
      "image/png",
      100,
    ],
  ])(
    "rejects %s, deletes the object and releases the reservation",
    async (_, body, storedType, declaredSize) => {
      const { uploads } = await createUploadBatch(
        s.member,
        s.event.id,
        { files: [jpegFile(declaredSize)] },
        storage,
      );
      const key = `events/${s.event.id}/photos/${uploads[0]!.photoId}`;
      storage.simulateBrowserUpload(key, body, storedType);

      const { results } = await completeUploads(
        s.member,
        { photoIds: [uploads[0]!.photoId] },
        storage,
      );

      expect(results[0]).toMatchObject({ status: "FAILED" });
      expect(storage.objects.has(key)).toBe(false);
      expect(storage.deletedKeys).toContain(key);
      expect(await db.photo.count()).toBe(0);
    },
  );

  it("keeps a rejected upload as FAILED (still counted) if its object cannot be deleted", async () => {
    const { uploads } = await createUploadBatch(
      s.member,
      s.event.id,
      { files: [jpegFile(100)] },
      storage,
    );
    storage.simulateBrowserUpload(
      `events/${s.event.id}/photos/${uploads[0]!.photoId}`,
      imageBytes.html(100),
      "image/jpeg",
    );
    storage.failDeletes = true;

    const { results } = await completeUploads(
      s.member,
      { photoIds: [uploads[0]!.photoId] },
      storage,
    );

    expect(results[0]).toMatchObject({ status: "FAILED" });
    const photo = await db.photo.findUniqueOrThrow({
      where: { id: uploads[0]!.photoId },
    });
    expect(photo.status).toBe("FAILED");
    const reserved = await db.photo.aggregate({ _sum: { sizeBytes: true } });
    expect(reserved._sum.sizeBytes).toBe(100);
  });

  it("leaves the upload pending (retryable) when storage cannot be reached", async () => {
    const [upload] = await signAndUpload();
    storage.head = async () => {
      throw new Error("storage unavailable");
    };

    const { results } = await completeUploads(
      s.member,
      { photoIds: [upload!.photoId] },
      storage,
    );

    expect(results[0]).toMatchObject({ status: "FAILED" });
    expect(
      (await db.photo.findUniqueOrThrow({ where: { id: upload!.photoId } }))
        .status,
    ).toBe("PENDING");
  });

  it("does not let a user complete someone else's upload", async () => {
    const [upload] = await signAndUpload(s.member);

    await expect(
      completeUploads(s.otherMember, { photoIds: [upload!.photoId] }, storage),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      completeUploads(s.adminA, { photoIds: [upload!.photoId] }, storage),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(
      (await db.photo.findUniqueOrThrow({ where: { id: upload!.photoId } }))
        .status,
    ).toBe("PENDING");
  });

  it("does not re-process an already completed upload", async () => {
    const [upload] = await signAndUpload();
    await completeUploads(s.member, { photoIds: [upload!.photoId] }, storage);
    storage.objects.clear(); // would fail verification if checked again

    await expect(
      completeUploads(s.member, { photoIds: [upload!.photoId] }, storage),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(
      (await db.photo.findUniqueOrThrow({ where: { id: upload!.photoId } }))
        .status,
    ).toBe("UPLOADED");
  });

  it("refuses to complete after the member was removed from the event", async () => {
    const [upload] = await signAndUpload();
    await db.eventMember.deleteMany({ where: { userId: s.member.id } });

    await expect(
      completeUploads(s.member, { photoIds: [upload!.photoId] }, storage),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("reports ids that are not pending uploads of the caller alongside real ones", async () => {
    const [mine] = await signAndUpload(s.member);
    const someoneElses = await createPhoto(
      s.event.id,
      s.otherMember.id,
      PhotoStatus.PENDING,
    );

    const { results } = await completeUploads(
      s.member,
      { photoIds: [mine!.photoId, someoneElses.id] },
      storage,
    );

    expect(results).toEqual([
      { photoId: mine!.photoId, status: "UPLOADED" },
      expect.objectContaining({ photoId: someoneElses.id, status: "FAILED" }),
    ]);
    expect(
      (await db.photo.findUniqueOrThrow({ where: { id: someoneElses.id } }))
        .status,
    ).toBe("PENDING");
  });

  it("rejects malformed input", async () => {
    await expect(
      completeUploads(s.member, { photoIds: ["../../x"] }, storage),
    ).rejects.toBeInstanceOf(ValidationError);
  });
});

describe("upload API rate limits", () => {
  /** Sends `count` requests at once; every one counts, whatever its outcome. */
  const flood = (count: number, send: () => Promise<unknown>) =>
    Promise.all(
      Array.from({ length: count }, () => send().catch((e: unknown) => e)),
    );

  it(`allows ${UPLOAD_SIGN_RATE_LIMIT.max} signing requests a minute per user, then refuses without reserving`, async () => {
    const results = await flood(UPLOAD_SIGN_RATE_LIMIT.max - 1, () =>
      createUploadBatch(s.member, s.event.id, { files: [] }, storage),
    );
    expect(results.every((result) => result instanceof ValidationError)).toBe(
      true,
    );

    // The last request within the limit still works...
    await expect(
      createUploadBatch(s.member, s.event.id, { files: [jpegFile()] }, storage),
    ).resolves.toMatchObject({ uploads: [expect.any(Object)] });

    // ...the next one is refused before anything is reserved or signed.
    const error = await createUploadBatch(
      s.member,
      s.event.id,
      { files: [jpegFile()] },
      storage,
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RateLimitedError);
    expect((error as RateLimitedError).retryAfterSeconds).toBeGreaterThan(0);
    expect(await db.photo.count()).toBe(1);
    expect(storage.presignedPuts).toHaveLength(1);

    // Limits are per user.
    await expect(
      createUploadBatch(
        s.otherMember,
        s.event.id,
        { files: [jpegFile()] },
        storage,
      ),
    ).resolves.toBeDefined();
  });

  it("counts requests for inaccessible events too, so floods are limited", async () => {
    const results = await flood(UPLOAD_SIGN_RATE_LIMIT.max, () =>
      createUploadBatch(
        s.unassigned,
        s.event.id,
        { files: [jpegFile()] },
        storage,
      ),
    );
    expect(results.every((result) => result instanceof NotFoundError)).toBe(
      true,
    );

    await expect(
      createUploadBatch(
        s.unassigned,
        s.event.id,
        { files: [jpegFile()] },
        storage,
      ),
    ).rejects.toBeInstanceOf(RateLimitedError);
  });

  it(`allows ${UPLOAD_COMPLETE_RATE_LIMIT.max} completion requests a minute per user`, async () => {
    const results = await flood(UPLOAD_COMPLETE_RATE_LIMIT.max, () =>
      completeUploads(s.member, { photoIds: ["nothing"] }, storage),
    );
    expect(results.every((result) => result instanceof NotFoundError)).toBe(
      true,
    );

    await expect(
      completeUploads(s.member, { photoIds: ["nothing"] }, storage),
    ).rejects.toBeInstanceOf(RateLimitedError);
  });
});
