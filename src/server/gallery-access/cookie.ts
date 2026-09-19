import "server-only";
import { env } from "@/env";

const secure = new URL(env.BETTER_AUTH_URL).protocol === "https:";

/**
 * Name of the cookie holding a customer's gallery access token. Each
 * gallery's cookie is scoped to that gallery's path, so the browser only
 * ever sends it to that gallery and galleries never overwrite each other.
 */
export const GALLERY_ACCESS_COOKIE = secure
  ? "__Secure-gallery_access"
  : "gallery_access";

/** Path the access cookie for `slug` is scoped to. */
export const galleryPath = (slug: string) => `/gallery/${slug}`;

export function galleryAccessCookieOptions(
  slug: string,
  maxAgeSeconds: number,
) {
  return {
    httpOnly: true,
    secure,
    // Lax so the cookie is still sent when a customer opens the shared link
    // from an email or chat app (a top-level navigation).
    sameSite: "lax" as const,
    path: galleryPath(slug),
    maxAge: maxAgeSeconds,
  };
}
