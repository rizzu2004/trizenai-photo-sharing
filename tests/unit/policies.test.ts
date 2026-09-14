import { describe, expect, it } from "vitest";
import { Role } from "@/generated/prisma/enums";
import {
  assertAdmin,
  resolveEventAccess,
  type Actor,
} from "@/server/authz/policies";
import { ForbiddenError } from "@/server/errors";

const admin: Actor = { id: "admin-1", role: Role.ADMIN };
const member: Actor = { id: "member-1", role: Role.TEAM_MEMBER };

describe("resolveEventAccess", () => {
  it("gives the owning admin OWNER access", () => {
    expect(
      resolveEventAccess(admin, { ownerId: "admin-1", actorIsMember: false }),
    ).toBe("OWNER");
  });

  it("gives an admin no access to another admin's event", () => {
    expect(
      resolveEventAccess(admin, { ownerId: "admin-2", actorIsMember: false }),
    ).toBeNull();
  });

  it("never lets an admin in through a membership row", () => {
    expect(
      resolveEventAccess(admin, { ownerId: "admin-2", actorIsMember: true }),
    ).toBeNull();
  });

  it("gives an assigned team member MEMBER access", () => {
    expect(
      resolveEventAccess(member, { ownerId: "admin-1", actorIsMember: true }),
    ).toBe("MEMBER");
  });

  it("gives an unassigned team member no access", () => {
    expect(
      resolveEventAccess(member, { ownerId: "admin-1", actorIsMember: false }),
    ).toBeNull();
  });

  it("never treats a team member as an owner", () => {
    expect(
      resolveEventAccess(member, { ownerId: "member-1", actorIsMember: false }),
    ).toBeNull();
  });

  it("fails closed for an unknown role", () => {
    const unknown = { id: "x", role: "SUPERUSER" } as unknown as Actor;
    expect(
      resolveEventAccess(unknown, { ownerId: "x", actorIsMember: true }),
    ).toBeNull();
  });
});

describe("assertAdmin", () => {
  it("allows admins", () => {
    expect(() => assertAdmin(admin)).not.toThrow();
  });

  it("rejects team members with a 403", () => {
    expect(() => assertAdmin(member)).toThrow(ForbiddenError);
  });
});
