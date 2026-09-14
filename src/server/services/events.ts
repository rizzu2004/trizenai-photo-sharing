import "server-only";
import { PhotoStatus, Role } from "@/generated/prisma/enums";
import { eventFormSchema } from "@/lib/validation/event";
import {
  assertAdmin,
  assertCanManageEvent,
  assertCanViewEvent,
  type Actor,
  type EventAccess,
} from "@/server/authz/policies";
import { db } from "@/server/db";
import { parseInput } from "@/server/validate";

export const EVENT_LIST_LIMIT = 100;

export type EventSummary = {
  id: string;
  name: string;
  eventDate: Date | null;
  createdAt: Date;
  /** Admins: all uploaded photos. Team members: their own uploads only. */
  photoCount: number;
  /** Assigned team members (admins only). */
  memberCount: number | null;
};

/**
 * Events visible to the actor: events they own (admins) or are assigned to
 * (team members). The query itself is scoped, so nothing else can leak.
 */
export async function listAccessibleEvents(
  actor: Actor,
): Promise<EventSummary[]> {
  if (actor.role === Role.ADMIN) {
    const events = await db.event.findMany({
      where: { ownerId: actor.id },
      orderBy: { createdAt: "desc" },
      take: EVENT_LIST_LIMIT,
      select: {
        id: true,
        name: true,
        eventDate: true,
        createdAt: true,
        _count: {
          select: {
            photos: { where: { status: PhotoStatus.UPLOADED } },
            members: true,
          },
        },
      },
    });
    return events.map(({ _count, ...event }) => ({
      ...event,
      photoCount: _count.photos,
      memberCount: _count.members,
    }));
  }

  if (actor.role === Role.TEAM_MEMBER) {
    const events = await db.event.findMany({
      where: { members: { some: { userId: actor.id } } },
      orderBy: { createdAt: "desc" },
      take: EVENT_LIST_LIMIT,
      select: {
        id: true,
        name: true,
        eventDate: true,
        createdAt: true,
        _count: {
          select: {
            photos: {
              where: { status: PhotoStatus.UPLOADED, uploadedById: actor.id },
            },
          },
        },
      },
    });
    return events.map(({ _count, ...event }) => ({
      ...event,
      photoCount: _count.photos,
      memberCount: null,
    }));
  }

  return [];
}

/** Creates an event owned by the calling admin. */
export async function createEvent(
  actor: Actor,
  input: unknown,
): Promise<{ id: string }> {
  assertAdmin(actor);
  const data = parseInput(eventFormSchema, input);
  return db.event.create({
    data: { ...data, ownerId: actor.id },
    select: { id: true },
  });
}

/** Updates an event's details. Owner only; others get 404 (or 403 if assigned). */
export async function updateEvent(
  actor: Actor,
  eventId: string,
  input: unknown,
): Promise<void> {
  await assertCanManageEvent(actor, eventId);
  const data = parseInput(eventFormSchema, input);
  await db.event.update({ where: { id: eventId }, data });
}

export type EventDetail = {
  id: string;
  name: string;
  description: string | null;
  eventDate: Date | null;
  createdAt: Date;
  ownerName: string;
  access: EventAccess;
  /** Uploaded photos the actor can see: all for the owner, own for members. */
  visiblePhotoCount: number;
  /** Assigned team members (owner only). */
  memberCount: number | null;
};

/** An event the actor may view, with counts scoped to what they may see. */
export async function getEventDetail(
  actor: Actor,
  eventId: string,
): Promise<EventDetail> {
  const access = await assertCanViewEvent(actor, eventId);
  const photoScope =
    access === "OWNER"
      ? { status: PhotoStatus.UPLOADED }
      : { status: PhotoStatus.UPLOADED, uploadedById: actor.id };

  const event = await db.event.findUniqueOrThrow({
    where: { id: eventId },
    select: {
      id: true,
      name: true,
      description: true,
      eventDate: true,
      createdAt: true,
      owner: { select: { name: true } },
      _count: { select: { photos: { where: photoScope }, members: true } },
    },
  });

  return {
    id: event.id,
    name: event.name,
    description: event.description,
    eventDate: event.eventDate,
    createdAt: event.createdAt,
    ownerName: event.owner.name,
    access,
    visiblePhotoCount: event._count.photos,
    memberCount: access === "OWNER" ? event._count.members : null,
  };
}
