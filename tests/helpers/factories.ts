import { randomUUID } from "node:crypto";
import { PhotoStatus, Role } from "@/generated/prisma/enums";
import { auth } from "@/server/auth/auth";
import { db } from "@/server/db";

const uniqueEmail = (prefix: string) =>
  `${prefix}-${randomUUID()}@example.test`;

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
) {
  const id = randomUUID();
  return db.photo.create({
    data: {
      eventId,
      uploadedById,
      originalFilename: "photo.jpg",
      storageKey: `events/${eventId}/photos/${id}`,
      contentType: "image/jpeg",
      sizeBytes: 1024,
      status,
    },
  });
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
