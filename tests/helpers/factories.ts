import { randomUUID } from "node:crypto";
import { PhotoStatus, Role } from "@/generated/prisma/enums";
import type { Actor } from "@/server/authz/policies";
import { auth } from "@/server/auth/auth";
import { db } from "@/server/db";
import { photoStorageKey } from "@/server/storage/keys";

const uniqueEmail = (prefix: string) =>
  `${prefix}-${randomUUID()}@example.test`;

export const asActor = (user: { id: string; role: Actor["role"] }): Actor => ({
  id: user.id,
  role: user.role,
});

export function createAdmin(name = "Test Admin") {
  return db.user.create({
    data: {
      id: randomUUID(),
      name,
      email: uniqueEmail("admin"),
      role: Role.ADMIN,
    },
  });
}

export function createTeamMember(managedById: string, name = "Test Member") {
  return db.user.create({
    data: {
      id: randomUUID(),
      name,
      email: uniqueEmail("member"),
      role: Role.TEAM_MEMBER,
      managedById,
    },
  });
}

export function createEvent(ownerId: string, name = "Test Event") {
  return db.event.create({ data: { name, ownerId } });
}

export function assignToEvent(eventId: string, userId: string) {
  return db.eventMember.create({ data: { eventId, userId } });
}

export function createPhoto(
  eventId: string,
  uploadedById: string,
  status: PhotoStatus = PhotoStatus.UPLOADED,
  overrides: { sizeBytes?: number; contentType?: string } = {},
) {
  const id = randomUUID().replaceAll("-", "");
  return db.photo.create({
    data: {
      id,
      eventId,
      uploadedById,
      originalFilename: "photo.jpg",
      storageKey: photoStorageKey(eventId, id),
      contentType: overrides.contentType ?? "image/jpeg",
      sizeBytes: overrides.sizeBytes ?? 1024,
      status,
      uploadedAt: status === PhotoStatus.UPLOADED ? new Date() : null,
    },
  });
}

/** Minimal byte sequences that pass (or fail) magic-byte checks. */
export const imageBytes = {
  jpeg: (size = 64) => padTo(size, [0xff, 0xd8, 0xff, 0xe0]),
  png: (size = 64) =>
    padTo(size, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  webp: (size = 64) =>
    padTo(size, [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]),
  html: (size = 64) => padTo(size, [...new TextEncoder().encode("<html>")]),
};

function padTo(size: number, prefix: number[]): Uint8Array {
  const bytes = new Uint8Array(size);
  bytes.set(prefix.slice(0, size));
  return bytes;
}

/** Sends a JSON request through Better Auth's HTTP handler, like a browser would. */
export function authRequest(
  endpoint: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  return auth.handler(
    new Request(`http://localhost:3000/api/auth${endpoint}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        ...headers,
      },
      body: JSON.stringify(body),
    }),
  );
}
