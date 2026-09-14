import { beforeEach, describe, expect, it } from "vitest";
import { getEventAccess } from "@/server/authz/policies";
import { db } from "@/server/db";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@/server/errors";
import {
  assignMemberToEvent,
  createTeamMember,
  listEventMembers,
  listTeamMembers,
  removeMemberFromEvent,
} from "@/server/services/team";
import {
  asActor,
  authRequest,
  createAdmin,
  createEvent,
  createTeamMember as insertTeamMember,
} from "../helpers/factories";

const PASSWORD = "initial-password-123";

async function seed() {
  const adminA = await createAdmin("Admin A");
  const adminB = await createAdmin("Admin B");
  const eventA = await createEvent(adminA.id, "Event A");
  const eventB = await createEvent(adminB.id, "Event B");
  const memberOfB = await insertTeamMember(adminB.id, "B's member");
  return {
    adminA: asActor(adminA),
    adminB: asActor(adminB),
    eventA,
    eventB,
    memberOfB: asActor(memberOfB),
  };
}

let s: Awaited<ReturnType<typeof seed>>;
beforeEach(async () => {
  s = await seed();
});

describe("createTeamMember", () => {
  it("creates a team member in the admin's workspace who can sign in", async () => {
    const created = await createTeamMember(s.adminA, {
      name: "Ravi Kumar",
      email: "Ravi@Example.test",
      password: PASSWORD,
    });

    const user = await db.user.findUniqueOrThrow({
      where: { id: created.id },
      include: { accounts: true },
    });
    expect(user).toMatchObject({
      email: "ravi@example.test",
      role: "TEAM_MEMBER",
      managedById: s.adminA.id,
    });
    expect(user.accounts[0]?.providerId).toBe("credential");
    expect(user.accounts[0]?.password).not.toContain(PASSWORD);

    const signIn = await authRequest("/sign-in/email", {
      email: "ravi@example.test",
      password: PASSWORD,
    });
    expect(signIn.status).toBe(200);
  });

  it("forbids team members from creating accounts", async () => {
    await expect(
      createTeamMember(s.memberOfB, {
        name: "Sneaky",
        email: "sneaky@example.test",
        password: PASSWORD,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(
      await db.user.findUnique({ where: { email: "sneaky@example.test" } }),
    ).toBeNull();
  });

  it("rejects a duplicate email and invalid input", async () => {
    await createTeamMember(s.adminA, {
      name: "Ravi",
      email: "ravi@example.test",
      password: PASSWORD,
    });
    await expect(
      createTeamMember(s.adminB, {
        name: "Ravi again",
        email: "RAVI@example.test",
        password: PASSWORD,
      }),
    ).rejects.toBeInstanceOf(ConflictError);
    await expect(
      createTeamMember(s.adminA, {
        name: "Weak",
        email: "weak@example.test",
        password: "short",
      }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("never lets the caller choose the role or manager", async () => {
    const created = await createTeamMember(s.adminA, {
      name: "Not An Admin",
      email: "notadmin@example.test",
      password: PASSWORD,
      role: "ADMIN",
      managedById: s.adminB.id,
    });
    expect(
      await db.user.findUniqueOrThrow({ where: { id: created.id } }),
    ).toMatchObject({ role: "TEAM_MEMBER", managedById: s.adminA.id });
  });
});

describe("listTeamMembers", () => {
  it("lists only the admin's own team members", async () => {
    await createTeamMember(s.adminA, {
      name: "A member",
      email: "a-member@example.test",
      password: PASSWORD,
    });

    const aTeam = await listTeamMembers(s.adminA);
    const bTeam = await listTeamMembers(s.adminB);

    expect(aTeam.map((m) => m.email)).toEqual(["a-member@example.test"]);
    expect(bTeam.map((m) => m.name)).toEqual(["B's member"]);
    await expect(listTeamMembers(s.memberOfB)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });
});

describe("event assignment", () => {
  it("assigns and removes the admin's own member, granting and revoking event access", async () => {
    const member = asActor(await insertTeamMember(s.adminA.id));

    await assignMemberToEvent(s.adminA, {
      eventId: s.eventA.id,
      userId: member.id,
    });
    // Idempotent: assigning twice is fine.
    await assignMemberToEvent(s.adminA, {
      eventId: s.eventA.id,
      userId: member.id,
    });
    expect(await getEventAccess(member, s.eventA.id)).toBe("MEMBER");
    expect(
      (await listEventMembers(s.adminA, s.eventA.id)).map((m) => m.userId),
    ).toEqual([member.id]);

    await removeMemberFromEvent(s.adminA, {
      eventId: s.eventA.id,
      userId: member.id,
    });
    expect(await getEventAccess(member, s.eventA.id)).toBeNull();
  });

  it("refuses to assign another admin's team member", async () => {
    await expect(
      assignMemberToEvent(s.adminA, {
        eventId: s.eventA.id,
        userId: s.memberOfB.id,
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(await getEventAccess(s.memberOfB, s.eventA.id)).toBeNull();
  });

  it("refuses to assign an admin account as a team member", async () => {
    await expect(
      assignMemberToEvent(s.adminA, {
        eventId: s.eventA.id,
        userId: s.adminB.id,
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("does not let an admin manage another admin's event", async () => {
    await expect(
      assignMemberToEvent(s.adminA, {
        eventId: s.eventB.id,
        userId: s.memberOfB.id,
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      listEventMembers(s.adminA, s.eventB.id),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      removeMemberFromEvent(s.adminA, {
        eventId: s.eventB.id,
        userId: s.memberOfB.id,
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("does not let an assigned team member manage the team", async () => {
    const member = asActor(await insertTeamMember(s.adminA.id));
    await assignMemberToEvent(s.adminA, {
      eventId: s.eventA.id,
      userId: member.id,
    });
    const other = await insertTeamMember(s.adminA.id);

    await expect(
      assignMemberToEvent(member, { eventId: s.eventA.id, userId: other.id }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(listEventMembers(member, s.eventA.id)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });
});
