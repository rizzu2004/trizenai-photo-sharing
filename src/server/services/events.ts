import "server-only";
import { PhotoStatus, Role } from "@/generated/prisma/enums";
import type { Actor } from "@/server/authz/policies";
import { db } from "@/server/db";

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
