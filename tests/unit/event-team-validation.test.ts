import { describe, expect, it } from "vitest";
import { eventFormSchema, toDateInputValue } from "@/lib/validation/event";
import {
  createTeamMemberSchema,
  eventMemberSchema,
} from "@/lib/validation/team";

describe("eventFormSchema", () => {
  const valid = {
    name: "  Arjun & Priya Wedding ",
    eventDate: "2026-09-20",
    description: "",
  };

  it("trims the name, parses the date at UTC midnight and nulls a blank description", () => {
    expect(eventFormSchema.parse(valid)).toEqual({
      name: "Arjun & Priya Wedding",
      eventDate: new Date("2026-09-20T00:00:00.000Z"),
      description: null,
    });
  });

  it("allows an event without a date", () => {
    expect(
      eventFormSchema.parse({ ...valid, eventDate: "" }).eventDate,
    ).toBeNull();
  });

  it.each([
    "2026-02-30",
    "20-09-2026",
    "2026/09/20",
    "1999-12-31",
    "2101-01-01",
    "tomorrow",
  ])("rejects the date %j", (eventDate) => {
    expect(eventFormSchema.safeParse({ ...valid, eventDate }).success).toBe(
      false,
    );
  });

  it("bounds the name and description", () => {
    expect(eventFormSchema.safeParse({ ...valid, name: "A" }).success).toBe(
      false,
    );
    expect(
      eventFormSchema.safeParse({ ...valid, name: "A".repeat(121) }).success,
    ).toBe(false);
    expect(
      eventFormSchema.safeParse({ ...valid, description: "d".repeat(2001) })
        .success,
    ).toBe(false);
  });

  it("round-trips a stored date for the edit form", () => {
    expect(toDateInputValue(new Date("2026-09-20T00:00:00.000Z"))).toBe(
      "2026-09-20",
    );
    expect(toDateInputValue(null)).toBe("");
  });
});

describe("team schemas", () => {
  it("validates a new team member like a registration", () => {
    const valid = {
      name: "Ravi Kumar",
      email: " Ravi@Example.com ",
      password: "long-enough-pw",
    };
    expect(createTeamMemberSchema.parse(valid).email).toBe("ravi@example.com");
    expect(
      createTeamMemberSchema.safeParse({ ...valid, password: "short" }).success,
    ).toBe(false);
    expect(
      createTeamMemberSchema.safeParse({ ...valid, email: "nope" }).success,
    ).toBe(false);
  });

  it("strips an injected role from a new team member", () => {
    const parsed = createTeamMemberSchema.parse({
      name: "Ravi Kumar",
      email: "ravi@example.com",
      password: "long-enough-pw",
      role: "ADMIN",
    });
    expect(parsed).not.toHaveProperty("role");
  });

  it("requires well-formed ids for assignments", () => {
    expect(
      eventMemberSchema.safeParse({ eventId: "evt1", userId: "user1" }).success,
    ).toBe(true);
    expect(
      eventMemberSchema.safeParse({ eventId: "evt1", userId: "../x" }).success,
    ).toBe(false);
  });
});
