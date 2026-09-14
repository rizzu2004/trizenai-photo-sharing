import { describe, expect, it } from "vitest";
import { formatEventDate, initials, roleLabel } from "@/lib/format";

describe("format helpers", () => {
  it("formats calendar dates without shifting the day", () => {
    expect(formatEventDate(new Date("2026-09-20T00:00:00.000Z"))).toBe(
      "20 Sept 2026",
    );
  });

  it.each([
    ["Asha Rao", "AR"],
    ["asha", "A"],
    ["  Priya  Lakshmi Iyer ", "PI"],
    ["", "?"],
  ])("initials(%j) = %s", (name, expected) => {
    expect(initials(name)).toBe(expected);
  });

  it("labels roles", () => {
    expect(roleLabel("ADMIN")).toBe("Admin");
    expect(roleLabel("TEAM_MEMBER")).toBe("Team member");
  });
});
