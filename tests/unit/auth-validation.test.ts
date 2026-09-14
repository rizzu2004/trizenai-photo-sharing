import { describe, expect, it } from "vitest";
import {
  loginSchema,
  registerSchema,
  signUpBodySchema,
} from "@/lib/validation/auth";

describe("loginSchema", () => {
  it("normalizes the email address", () => {
    const result = loginSchema.parse({
      email: "  Asha@Example.COM ",
      password: "anything",
    });
    expect(result.email).toBe("asha@example.com");
  });

  it("rejects an invalid email", () => {
    expect(
      loginSchema.safeParse({ email: "not-an-email", password: "x" }).success,
    ).toBe(false);
  });

  it("requires a password but does not reveal the password policy", () => {
    expect(
      loginSchema.safeParse({ email: "a@b.co", password: "" }).success,
    ).toBe(false);
    expect(
      loginSchema.safeParse({ email: "a@b.co", password: "short" }).success,
    ).toBe(true);
  });
});

describe("registerSchema", () => {
  const valid = {
    name: "  Asha Rao ",
    email: "asha@example.com",
    password: "correct-horse",
    confirmPassword: "correct-horse",
  };

  it("accepts valid input and trims the name", () => {
    expect(registerSchema.parse(valid).name).toBe("Asha Rao");
  });

  it("rejects mismatched passwords on the confirm field", () => {
    const result = registerSchema.safeParse({
      ...valid,
      confirmPassword: "different",
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["confirmPassword"]);
  });

  it("enforces password length bounds", () => {
    const short = "a".repeat(7);
    const long = "a".repeat(129);
    expect(
      registerSchema.safeParse({
        ...valid,
        password: short,
        confirmPassword: short,
      }).success,
    ).toBe(false);
    expect(
      registerSchema.safeParse({
        ...valid,
        password: long,
        confirmPassword: long,
      }).success,
    ).toBe(false);
  });
});

describe("signUpBodySchema (server-side sign-up validation)", () => {
  it("rejects names that are too short or too long", () => {
    const base = { email: "asha@example.com", password: "correct-horse" };
    expect(signUpBodySchema.safeParse({ ...base, name: "A" }).success).toBe(
      false,
    );
    expect(
      signUpBodySchema.safeParse({ ...base, name: "A".repeat(101) }).success,
    ).toBe(false);
  });

  it("strips unknown fields such as an injected role", () => {
    const parsed = signUpBodySchema.parse({
      name: "Asha",
      email: "asha@example.com",
      password: "correct-horse",
      role: "TEAM_MEMBER",
    });
    expect(parsed).not.toHaveProperty("role");
  });
});
