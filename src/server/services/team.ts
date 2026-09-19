import "server-only";
import { generateRandomString, hashPassword } from "better-auth/crypto";
import { Role } from "@/generated/prisma/enums";
import {
  createTeamMemberSchema,
  eventMemberSchema,
} from "@/lib/validation/team";
import {
  assertAdmin,
  assertCanManageEvent,
  type Actor,
} from "@/server/authz/policies";
import { db } from "@/server/db";
import { ConflictError, NotFoundError } from "@/server/errors";
import { isUniqueConstraintError } from "@/server/prisma-errors";
import { enforceRateLimit, type RateLimitRule } from "@/server/rate-limit";
import { parseInput } from "@/server/validate";

export const TEAM_LIST_LIMIT = 200;

/**
 * New team-member logins per admin. Password hashing is deliberately
 * expensive, so this stops scripted account creation from burning server
 * resources while leaving room to onboard a whole team at once.
 */
export const TEAM_MEMBER_CREATE_RATE_LIMIT: RateLimitRule = {
  max: 30,
  windowSeconds: 60 * 60,
};

export type TeamMemberSummary = {
  id: string;
  name: string;
  email: string;
  createdAt: Date;
  eventCount: number;
  photoCount: number;
};

const newId = () => generateRandomString(32, "a-z", "A-Z", "0-9");

/**
 * Creates a login for a team member in the admin's own workspace. The
 * password is hashed with Better Auth's hasher, so the account works with
 * the normal sign-in flow. The role is set server-side and can never be
 * chosen by the caller.
 */
export async function createTeamMember(
  actor: Actor,
  input: unknown,
): Promise<TeamMemberSummary> {
  assertAdmin(actor);
  const { name, email, password } = parseInput(createTeamMemberSchema, input);
  await enforceRateLimit(
    `team-member-create:${actor.id}`,
    TEAM_MEMBER_CREATE_RATE_LIMIT,
    "Too many new accounts at once. Please wait a while and try again.",
  );
  const passwordHash = await hashPassword(password);
  const userId = newId();

  try {
    const member = await db.user.create({
      data: {
        id: userId,
        name,
        email,
        role: Role.TEAM_MEMBER,
        managedById: actor.id,
        accounts: {
          create: {
            id: newId(),
            accountId: userId,
            providerId: "credential",
            password: passwordHash,
          },
        },
      },
      select: { id: true, name: true, email: true, createdAt: true },
    });
    return { ...member, eventCount: 0, photoCount: 0 };
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw new ConflictError("An account with this email already exists.");
    }
    throw error;
  }
}

/** The admin's own team members. Never another admin's. */
export async function listTeamMembers(
  actor: Actor,
): Promise<TeamMemberSummary[]> {
  assertAdmin(actor);
  const members = await db.user.findMany({
    where: { managedById: actor.id, role: Role.TEAM_MEMBER },
    orderBy: { createdAt: "desc" },
    take: TEAM_LIST_LIMIT,
    select: {
      id: true,
      name: true,
      email: true,
      createdAt: true,
      _count: { select: { memberships: true, photos: true } },
    },
  });
  return members.map(({ _count, ...member }) => ({
    ...member,
    eventCount: _count.memberships,
    photoCount: _count.photos,
  }));
}

export type EventMemberSummary = {
  userId: string;
  name: string;
  email: string;
  addedAt: Date;
};

/** Members assigned to an event. Owner-only, like the rest of team management. */
export async function listEventMembers(
  actor: Actor,
  eventId: string,
): Promise<EventMemberSummary[]> {
  await assertCanManageEvent(actor, eventId);
  const rows = await db.eventMember.findMany({
    where: { eventId },
    orderBy: { addedAt: "asc" },
    take: TEAM_LIST_LIMIT,
    select: {
      addedAt: true,
      user: { select: { id: true, name: true, email: true } },
    },
  });
  return rows.map((row) => ({
    userId: row.user.id,
    name: row.user.name,
    email: row.user.email,
    addedAt: row.addedAt,
  }));
}

/**
 * Assigns one of the admin's own team members to one of their own events.
 * Another admin's member, or an admin account, is reported as not found.
 */
export async function assignMemberToEvent(
  actor: Actor,
  input: unknown,
): Promise<void> {
  const { eventId, userId } = parseInput(eventMemberSchema, input);
  await assertCanManageEvent(actor, eventId);

  const member = await db.user.findFirst({
    where: { id: userId, role: Role.TEAM_MEMBER, managedById: actor.id },
    select: { id: true },
  });
  if (!member) throw new NotFoundError("Team member not found.");

  await db.eventMember.upsert({
    where: { eventId_userId: { eventId, userId } },
    create: { eventId, userId },
    update: {},
  });
}

/**
 * Removes an assignment. Photos the member already uploaded stay with the
 * event; they simply lose access to it.
 */
export async function removeMemberFromEvent(
  actor: Actor,
  input: unknown,
): Promise<void> {
  const { eventId, userId } = parseInput(eventMemberSchema, input);
  await assertCanManageEvent(actor, eventId);
  await db.eventMember.deleteMany({ where: { eventId, userId } });
}
