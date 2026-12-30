import { createHash, timingSafeEqual } from "node:crypto";
import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";

const staffPath = /^\/(dashboard|events|team|account)(\/|$)/;

function digest(value: string) {
  return createHash("sha256").update(value).digest();
}

// Require the outer demo login on Vercel. Local development can opt in by
// setting the same two variables. Better Auth still handles staff accounts.
export function proxy(request: NextRequest) {
  const username = process.env.BASIC_AUTH_USERNAME;
  const password = process.env.BASIC_AUTH_PASSWORD;
  const gated = process.env.VERCEL === "1" || !!username || !!password;
  const headers = new Headers(request.headers);
  if (gated) {
    if (!username || username.includes(":") || !password) {
      return new NextResponse("Demo unavailable", {
        status: 503,
        headers: { "Cache-Control": "no-store" },
      });
    }
    const token = headers.get("authorization")?.match(/^Basic +([^ ]+)$/i)?.[1];
    const expected = Buffer.from(`${username}:${password}`).toString("base64");
    if (!token || !timingSafeEqual(digest(token), digest(expected))) {
      return new NextResponse("Sign in to access Snaps", {
        status: 401,
        headers: {
          "WWW-Authenticate": 'Basic realm="Snaps", charset="UTF-8"',
          "Cache-Control": "no-store",
        },
      });
    }
    headers.delete("authorization");
  }

  if (!staffPath.test(request.nextUrl.pathname) || getSessionCookie(request)) {
    return NextResponse.next({ request: { headers } });
  }

  const loginUrl = new URL("/login", request.url);
  loginUrl.searchParams.set(
    "next",
    `${request.nextUrl.pathname}${request.nextUrl.search}`,
  );
  return NextResponse.redirect(loginUrl);
}

export const config = {
  matcher: "/:path*",
};
