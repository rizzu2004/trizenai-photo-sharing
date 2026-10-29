/**
 * Demo data for local development and interview demonstrations.
 *
 * Creates a self-contained demo workspace: an admin, a team member, an event
 * with sample photos in local storage, and a published PIN-protected gallery.
 * It is idempotent — re-running refreshes the demo's own credentials and
 * gallery without touching any other row — and `--reset` removes just that
 * workspace before rebuilding it.
 *
 *   npm run db:seed
 *   npm run db:seed -- --reset
 *
 * Photos come from `demo-photos/` when that directory holds images; otherwise
 * generated gradients are used, so the seed works with no assets at all.
 */
import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { config } from "dotenv";

config({ path: [".env.local", ".env"], quiet: true });

// Imported after the environment is loaded: these modules validate it on import.
const { PhotoStatus, GalleryStatus, Role } =
  await import("@/generated/prisma/enums");
const { db } = await import("@/server/db");
const { hashPin } = await import("@/server/gallery-access/pin");
const { generateGallerySlug } = await import("@/server/services/gallery");
const { localStorageRoot } = await import("@/server/storage");
const { putObject } = await import("@/server/storage/local");
const { photoStorageKey } = await import("@/server/storage/keys");
const { env } = await import("@/env");
const { hashPassword } = await import("better-auth/crypto");

const DEMO = {
  adminName: "Demo Admin",
  adminEmail: process.env.SEED_ADMIN_EMAIL || "admin@snaps.local",
  adminPassword: process.env.SEED_ADMIN_PASSWORD || "demo-admin-2026",
  memberName: "Demo Photographer",
  memberEmail: process.env.SEED_MEMBER_EMAIL || "photographer@snaps.local",
  memberPassword: process.env.SEED_MEMBER_PASSWORD || "demo-member-2026",
  eventName: "Arjun & Priya Wedding",
  galleryTitle: "Arjun & Priya — Highlights",
  pin: process.env.SEED_GALLERY_PIN || "246813",
  photoCount: 6,
};

const newId = () => randomUUID().replaceAll("-", "");

// --- sample images ---------------------------------------------------------

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes: Buffer): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const typed = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typed));
  return Buffer.concat([length, typed, crc]);
}

/** A smooth gradient PNG, so the gallery has something real to show. */
function gradientPng(index: number, width = 900, height = 600): Buffer {
  const hue = (index * 53) % 360;
  const raw = Buffer.alloc(height * (1 + width * 3));
  let offset = 0;
  for (let y = 0; y < height; y++) {
    raw[offset++] = 0; // filter: none
    for (let x = 0; x < width; x++) {
      const t = (x / width) * 0.7 + (y / height) * 0.3;
      const shade = 0.35 + t * 0.5;
      const [r, g, b] = hslToRgb((hue + t * 40) % 360, 0.55, shade);
      raw[offset++] = r;
      raw[offset++] = g;
      raw[offset++] = b;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: truecolour
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = (
    [
      [c, x, 0],
      [x, c, 0],
      [0, c, x],
      [0, x, c],
      [x, 0, c],
      [c, 0, x],
    ] as const
  )[Math.floor(h / 60) % 6]!;
  return [
    Math.round((r + m) * 255),
    Math.round((g + m) * 255),
    Math.round((b + m) * 255),
  ];
}

const CONTENT_TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

type SampleImage = { filename: string; contentType: string; body: Buffer };

async function sampleImages(): Promise<SampleImage[]> {
  const dir = path.resolve(process.cwd(), "demo-photos");
  try {
    const entries = (await readdir(dir))
      .filter((name) => CONTENT_TYPES[path.extname(name).toLowerCase()])
      .sort()
      .slice(0, 50);
    if (entries.length > 0) {
      console.log(`Using ${entries.length} image(s) from demo-photos/`);
      return Promise.all(
        entries.map(async (filename) => ({
          filename,
          contentType: CONTENT_TYPES[path.extname(filename).toLowerCase()]!,
          body: await readFile(path.join(dir, filename)),
        })),
      );
    }
  } catch {
    // No demo-photos directory: fall back to generated images.
  }
  return Array.from({ length: DEMO.photoCount }, (_, index) => ({
    filename: `sample-${String(index + 1).padStart(2, "0")}.png`,
    contentType: "image/png",
    body: gradientPng(index),
  }));
}

// --- seeding ---------------------------------------------------------------

/** Creates the user, or updates the demo account's name and password. */
async function upsertDemoUser(input: {
  email: string;
  name: string;
  password: string;
  role: (typeof Role)[keyof typeof Role];
  managedById: string | null;
}) {
  const passwordHash = await hashPassword(input.password);
  const existing = await db.user.findUnique({
    where: { email: input.email },
    select: { id: true },
  });

  if (existing) {
    await db.user.update({
      where: { id: existing.id },
      data: {
        name: input.name,
        role: input.role,
        managedById: input.managedById,
      },
    });
    const account = await db.account.findFirst({
      where: { userId: existing.id, providerId: "credential" },
      select: { id: true },
    });
    if (account) {
      await db.account.update({
        where: { id: account.id },
        data: { password: passwordHash },
      });
    } else {
      await db.account.create({
        data: {
          id: newId(),
          accountId: existing.id,
          providerId: "credential",
          userId: existing.id,
          password: passwordHash,
        },
      });
    }
    return existing.id;
  }

  const id = newId();
  await db.user.create({
    data: {
      id,
      name: input.name,
      email: input.email,
      role: input.role,
      managedById: input.managedById,
      accounts: {
        create: {
          id: newId(),
          accountId: id,
          providerId: "credential",
          password: passwordHash,
        },
      },
    },
  });
  return id;
}

/** Removes only the demo workspace: its event (cascading) and its two accounts. */
async function resetDemo() {
  const users = await db.user.findMany({
    where: { email: { in: [DEMO.adminEmail, DEMO.memberEmail] } },
    select: { id: true },
  });
  const userIds = users.map((user) => user.id);
  if (userIds.length === 0) return;

  const events = await db.event.findMany({
    where: { ownerId: { in: userIds }, name: DEMO.eventName },
    select: { id: true, photos: { select: { storageKey: true } } },
  });

  const { createLocalStorage } = await import("@/server/storage/local");
  const { appSubkey } = await import("@/server/secrets");
  const storage = createLocalStorage({
    rootDir: localStorageRoot(),
    baseUrl: env.BETTER_AUTH_URL,
    signingKey: appSubkey("local-storage-url"),
  });
  for (const event of events) {
    for (const photo of event.photos) await storage.delete(photo.storageKey);
  }

  await db.event.deleteMany({
    where: { id: { in: events.map((event) => event.id) } },
  });
  await db.user.deleteMany({
    where: { id: { in: userIds }, role: Role.TEAM_MEMBER },
  });
  await db.user.deleteMany({ where: { id: { in: userIds } } });
  console.log("Removed the previous demo workspace.");
}

async function seed() {
  if (process.argv.includes("--reset")) await resetDemo();

  const adminId = await upsertDemoUser({
    email: DEMO.adminEmail,
    name: DEMO.adminName,
    password: DEMO.adminPassword,
    role: Role.ADMIN,
    managedById: null,
  });
  const memberId = await upsertDemoUser({
    email: DEMO.memberEmail,
    name: DEMO.memberName,
    password: DEMO.memberPassword,
    role: Role.TEAM_MEMBER,
    managedById: adminId,
  });

  const event =
    (await db.event.findFirst({
      where: { ownerId: adminId, name: DEMO.eventName },
      select: { id: true },
    })) ??
    (await db.event.create({
      data: {
        name: DEMO.eventName,
        description:
          "Demo event. The team uploads here; selected photos are published to the customer gallery.",
        eventDate: new Date("2026-02-14T00:00:00.000Z"),
        ownerId: adminId,
      },
      select: { id: true },
    }));

  await db.eventMember.upsert({
    where: { eventId_userId: { eventId: event.id, userId: memberId } },
    create: { eventId: event.id, userId: memberId },
    update: {},
  });

  // Photos are only created when the event has none, so re-running never
  // duplicates them or orphans files on disk.
  let photoCount = await db.photo.count({ where: { eventId: event.id } });
  if (photoCount === 0) {
    const images = await sampleImages();
    const rootDir = localStorageRoot();
    for (const [index, image] of images.entries()) {
      const photoId = newId();
      const storageKey = photoStorageKey(event.id, photoId);
      await putObject(rootDir, storageKey, image.body, image.contentType);
      await db.photo.create({
        data: {
          id: photoId,
          eventId: event.id,
          // Spread the uploads across both demo accounts.
          uploadedById: index % 3 === 0 ? adminId : memberId,
          originalFilename: image.filename,
          storageKey,
          contentType: image.contentType,
          sizeBytes: image.body.byteLength,
          status: PhotoStatus.UPLOADED,
          uploadedAt: new Date(),
        },
      });
    }
    photoCount = images.length;
  }

  const gallery = await db.gallery.upsert({
    where: { eventId: event.id },
    create: {
      eventId: event.id,
      slug: generateGallerySlug(),
      title: DEMO.galleryTitle,
      pinHash: await hashPin(DEMO.pin),
      pinVersion: 1,
      status: GalleryStatus.PUBLISHED,
      publishedAt: new Date(),
    },
    update: {
      title: DEMO.galleryTitle,
      pinHash: await hashPin(DEMO.pin),
      // Any customer session from an earlier seed stops working.
      pinVersion: { increment: 1 },
      status: GalleryStatus.PUBLISHED,
      publishedAt: new Date(),
    },
    select: { id: true, slug: true },
  });

  // Publish roughly two thirds of the photos, so "selected vs uploaded" is
  // visible in the demo.
  const photos = await db.photo.findMany({
    where: { eventId: event.id, status: PhotoStatus.UPLOADED },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  const selected = photos.slice(
    0,
    Math.max(1, Math.ceil(photos.length * 0.67)),
  );
  await db.galleryPhoto.createMany({
    data: selected.map((photo) => ({
      galleryId: gallery.id,
      photoId: photo.id,
      eventId: event.id,
    })),
    skipDuplicates: true,
  });

  const selectedCount = await db.galleryPhoto.count({
    where: { galleryId: gallery.id },
  });

  console.log(`
Demo workspace ready.

  Admin          ${DEMO.adminEmail}  /  ${DEMO.adminPassword}
  Team member    ${DEMO.memberEmail}  /  ${DEMO.memberPassword}
  Event          ${DEMO.eventName}  (${photoCount} photos, ${selectedCount} selected)
  Gallery        ${env.BETTER_AUTH_URL}/gallery/${gallery.slug}
  Gallery PIN    ${DEMO.pin}
  Storage        ${localStorageRoot()}  (driver: ${env.storageDriver})

These are local demo credentials, not secrets. Re-run with --reset for a clean slate.
`);
}

try {
  await seed();
} finally {
  await db.$disconnect();
}
