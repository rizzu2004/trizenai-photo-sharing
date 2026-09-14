import { describe, expect, it } from "vitest";
import { toSessionUser } from "@/server/auth/session";

const base = { id: "u1", name: "Asha", email: "asha@example.com" };

describe("toSessionUser", () => {
  it("maps an admin", () => {
    expect(
      toSessionUser({ ...base, role: "ADMIN", managedById: null }),
    ).toEqual({
      ...base,
      role: "ADMIN",
      managedById: null,
    });
  });

  it("maps a team member with their managing admin", () => {
    expect(
      toSessionUser({ ...base, role: "TEAM_MEMBER", managedById: "a1" })
        ?.managedById,
    ).toBe("a1");
  });

  it.each([[undefined], [null], [""], ["SUPERUSER"], ["admin"]])(
    "fails closed for role %s",
    (role) => {
      expect(toSessionUser({ ...base, role })).toBeNull();
    },
  );
});
