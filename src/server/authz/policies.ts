import "server-only";
import { Role } from "@/generated/prisma/enums";
import { isValidId } from "@/lib/validation/common";
import { db } from "@/server/db";
import { ForbiddenError, NotFoundError } from "@/server/errors";

/** The minimum needed to make an authorization decision. */
export type Actor = { id: string; role: Role };

/** OWNER: the admin who owns the event. MEMBER: a team member assigned to it. */
export type EventAccess = "OWNER" | "MEMBER";

/**
 * Pure access rule. Admins only ever access events they own; team members
 * only events they are assigned to. Anything else (including an admin listed
 * as a "member", or an unknown role) gets no access.
 */
export function resolveEventAccess(
  actor: Actor,
  event: { ownerId: string; actorIsMember: boolean },
): EventAccess | null {
  if (actor.role === Role.ADMIN) {
    return event.ownerId === actor.id ? "OWNER" : null;
  }
  if (actor.role === Role.TEAM_MEMBER) {
    return event.actorIsMember ? "MEMBER" : null;
  }
  return null;
}

/** The actor's access to an event, or null if it doesn't exist or isn't theirs. */
export async function getEventAccess(
  actor: Actor,
  eventId: string,
): Promise<EventAccess | null> {
  if (!isValidId(eventId)) return null;

  const event = await db.event.findUnique({
    where: { id: eventId },
    select: {
      ownerId: true,
      members: {
        where: { userId: actor.id },
        select: { userId: true },
        take: 1,
      },
    },
  });
  if (!event) return null;

  return resolveEventAccess(actor, {
    ownerId: event.ownerId,
    actorIsMember: event.members.length > 0,
  });
}

/**
 * Any access to the event. Inaccessible events are reported as not found
 * (404), never as forbidden, so their existence is not revealed.
 */
export async function assertCanViewEvent(
  actor: Actor,
  eventId: string,
): Promise<EventAccess> {
  const access = await getEventAccess(actor, eventId);
  if (!access) throw new NotFoundError("Event not found.");
  return access;
}

/** Management (team, gallery, deleting others' photos) is owner-only. */
export async function assertCanManageEvent(
  actor: Actor,
  eventId: string,
): Promise<void> {
  const access = await assertCanViewEvent(actor, eventId);
  if (access !== "OWNER") {
    throw new ForbiddenError("Only the event's admin can do this.");
  }
}

/** The owning admin and assigned team members may upload photos. */
export async function assertCanUpload(
  actor: Actor,
  eventId: string,
): Promise<EventAccess> {
  return assertCanViewEvent(actor, eventId);
}

/** Workspace-level admin actions (e.g. creating events or team members). */
export function assertAdmin(actor: Actor): void {
  if (actor.role !== Role.ADMIN) {
    throw new ForbiddenError("Only admins can do this.");
  }
}
