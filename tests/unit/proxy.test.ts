import {
  unstable_doesMiddlewareMatch,
  getRedirectUrl,
} from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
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
  ])("does not run on public path %s", (url) => {
    expect(unstable_doesMiddlewareMatch({ config, url })).toBe(false);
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
