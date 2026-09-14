import { describe, expect, it } from "vitest";
import { auth } from "@/server/auth/auth";
import { toSessionUser } from "@/server/auth/session";
import { db } from "@/server/db";
import { authRequest, createAdmin } from "../helpers/factories";

const PASSWORD = "correct-horse-battery";

function signUp(body: Record<string, unknown>) {
  return authRequest("/sign-up/email", body);
}

describe("public sign-up", () => {
  it("creates an admin whose password is stored only as a hash", async () => {
    const response = await signUp({
      name: "Asha Rao",
      email: "asha@example.test",
      password: PASSWORD,
    });
    expect(response.status).toBe(200);

    const user = await db.user.findUniqueOrThrow({
      where: { email: "asha@example.test" },
      include: { accounts: true },
    });
    expect(user.role).toBe("ADMIN");
    expect(user.managedById).toBeNull();
    expect(user.accounts).toHaveLength(1);
    expect(user.accounts[0]?.password).toBeTruthy();
    expect(user.accounts[0]?.password).not.toContain(PASSWORD);
  });

  it("ignores a role injected into the request body", async () => {
    await signUp({
      name: "Mallory",
      email: "mallory@example.test",
      password: PASSWORD,
      role: "TEAM_MEMBER",
    });

    const user = await db.user.findUnique({
      where: { email: "mallory@example.test" },
    });
    expect(user?.role ?? "ADMIN").toBe("ADMIN");
    expect(await db.user.count({ where: { role: "TEAM_MEMBER" } })).toBe(0);
  });

  it("rejects an injected managedById", async () => {
    const admin = await createAdmin();
    const response = await signUp({
      name: "Mallory",
      email: "mallory2@example.test",
      password: PASSWORD,
      managedById: admin.id,
    });

    expect(response.status).toBe(400);
    expect(
      await db.user.findUnique({ where: { email: "mallory2@example.test" } }),
    ).toBeNull();
  });

  it("validates input server-side with the shared schema", async () => {
    const tooLongName = await signUp({
      name: "x".repeat(101),
      email: "long@example.test",
      password: PASSWORD,
    });
    const shortPassword = await signUp({
      name: "Short Pw",
      email: "short@example.test",
      password: "1234567",
    });
    const badEmail = await signUp({
      name: "Bad Email",
      email: "not-an-email",
      password: PASSWORD,
    });

    expect(tooLongName.status).toBe(400);
    expect(shortPassword.status).toBe(400);
    expect(badEmail.status).toBe(400);
    expect(await db.user.count()).toBe(0);
  });

  it("normalizes the email and trims the name", async () => {
    const response = await signUp({
      name: "  Priya  ",
      email: "  Priya@Example.TEST ",
      password: PASSWORD,
    });
    expect(response.status).toBe(200);

    const user = await db.user.findUniqueOrThrow({
      where: { email: "priya@example.test" },
    });
    expect(user.name).toBe("Priya");
  });

  it("rejects a second account with the same email", async () => {
    await signUp({
      name: "First",
      email: "dup@example.test",
      password: PASSWORD,
    });
    const response = await signUp({
      name: "Second",
      email: "DUP@example.test",
      password: PASSWORD,
    });

    expect(response.status).toBe(422);
    expect(await db.user.count({ where: { email: "dup@example.test" } })).toBe(
      1,
    );
  });
});

describe("sign-in and sessions", () => {
  async function registeredAdmin() {
    await signUp({
      name: "Asha Rao",
      email: "asha@example.test",
      password: PASSWORD,
    });
    return { email: "asha@example.test", password: PASSWORD };
  }

  it("rejects a wrong password without revealing which part was wrong", async () => {
    const credentials = await registeredAdmin();
    const wrongPassword = await authRequest("/sign-in/email", {
      ...credentials,
      password: "wrong-password",
    });
    const unknownEmail = await authRequest("/sign-in/email", {
      ...credentials,
      email: "nobody@example.test",
    });

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(await wrongPassword.json()).toEqual(await unknownEmail.json());
  });

  it("issues an httpOnly session cookie that resolves to the user and role", async () => {
    const credentials = await registeredAdmin();
    const response = await authRequest("/sign-in/email", credentials);
    expect(response.status).toBe(200);

    const setCookie = response.headers.get("set-cookie") ?? "";
    expect(setCookie).toMatch(/session_token=/);
    expect(setCookie.toLowerCase()).toContain("httponly");
    expect(setCookie.toLowerCase()).toContain("samesite=lax");

    const cookie = setCookie.split(";")[0]!;
    const session = await auth.api.getSession({
      headers: new Headers({ cookie }),
    });
    expect(session && toSessionUser(session.user)).toMatchObject({
      email: "asha@example.test",
      role: "ADMIN",
    });
  });

  it("revokes the session on sign-out", async () => {
    const credentials = await registeredAdmin();
    const signIn = await authRequest("/sign-in/email", credentials);
    const cookie = (signIn.headers.get("set-cookie") ?? "").split(";")[0]!;
    // Sign-up signs the user in too, so this is one of several sessions.
    const sessionsBefore = await db.session.count();

    const signOut = await authRequest("/sign-out", {}, { cookie });
    expect(signOut.status).toBe(200);

    // The signed-out session's cookie no longer resolves and its row is gone.
    expect(
      await auth.api.getSession({ headers: new Headers({ cookie }) }),
    ).toBeNull();
    expect(await db.session.count()).toBe(sessionsBefore - 1);
  });

  it("does not let a signed-in user change their own role", async () => {
    const credentials = await registeredAdmin();
    const signIn = await authRequest("/sign-in/email", credentials);
    const cookie = (signIn.headers.get("set-cookie") ?? "").split(";")[0]!;

    await authRequest(
      "/update-user",
      { role: "TEAM_MEMBER", managedById: "someone" },
      { cookie },
    );

    const user = await db.user.findUniqueOrThrow({
      where: { email: credentials.email },
    });
    expect(user.role).toBe("ADMIN");
    expect(user.managedById).toBeNull();
  });
});
