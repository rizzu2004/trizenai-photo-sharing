import {
  unstable_doesMiddlewareMatch,
  getRedirectUrl,
} from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { config, proxy } from "@/proxy";

describe("proxy matcher", () => {
  it.each([
    "/dashboard",
    "/events/abc",
    "/events/abc/photos",
    "/team",
    "/account",
  ])("runs on protected path %s", (url) => {
    expect(unstable_doesMiddlewareMatch({ config, url })).toBe(true);
  });

  it.each([
    "/",
    "/login",
    "/register",
    "/gallery/some-slug",
    "/api/auth/get-session",
    "/api/photos/complete",
    "/_next/static/chunks/app.js",
  ])("covers the demo route %s without requiring a staff session", (url) => {
    expect(unstable_doesMiddlewareMatch({ config, url })).toBe(true);
    expect(
      getRedirectUrl(proxy(new NextRequest("http://localhost:3000" + url))),
    ).toBeNull();
  });
});

describe("demo access", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("fails closed when the Vercel deployment lacks credentials", () => {
    vi.stubEnv("VERCEL", "1");
    expect(proxy(new NextRequest("https://example.org/")).status).toBe(503);
  });

  it("challenges anonymous or incorrect requests before staff redirects", () => {
    vi.stubEnv("BASIC_AUTH_USERNAME", "demo");
    vi.stubEnv("BASIC_AUTH_PASSWORD", "test:pass");
    for (const authorization of ["", "Basic bad", "Bearer token"]) {
      const response = proxy(
        new NextRequest("https://example.org/events", {
          headers: { authorization },
        }),
      );
      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toContain(
        'Basic realm="Snaps"',
      );
    }
  });

  it("forwards signed-in demo traffic without forwarding the password", () => {
    vi.stubEnv("BASIC_AUTH_USERNAME", "demo");
    vi.stubEnv("BASIC_AUTH_PASSWORD", "test:pass");
    const headers = {
      authorization:
        "Basic " + Buffer.from("demo:test:pass").toString("base64"),
    };
    const response = proxy(
      new NextRequest("https://example.org/api/auth/get-session", { headers }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.has("x-middleware-request-authorization")).toBe(
      false,
    );
    const staff = proxy(
      new NextRequest("https://example.org/dashboard", { headers }),
    );
    expect(getRedirectUrl(staff)).toContain("/login");
  });
});

describe("proxy", () => {
  it("redirects signed-out visitors to login, remembering where they were going", () => {
    const response = proxy(
      new NextRequest("http://localhost:3000/events/abc?tab=photos"),
    );
    const location = new URL(getRedirectUrl(response)!);
    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("next")).toBe("/events/abc?tab=photos");
  });

  it("lets requests with a session cookie through (the server still validates it)", () => {
    const request = new NextRequest("http://localhost:3000/dashboard", {
      headers: { cookie: "better-auth.session_token=opaque-token" },
    });
    expect(getRedirectUrl(proxy(request))).toBeNull();
  });
});
