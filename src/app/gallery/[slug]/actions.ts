"use server";

import { cookies, headers } from "next/headers";
import { clientIpFromHeaders } from "@/server/client-address";
import { actionError, type ActionResult } from "@/server/errors";
import {
  GALLERY_ACCESS_COOKIE,
  galleryAccessCookieOptions,
} from "@/server/gallery-access/cookie";
import {
  parseGallerySlug,
  unlockGallery,
} from "@/server/services/customer-gallery";

// Public entry points for customers, who have no account. The service checks
// that the gallery is published, verifies the PIN and enforces attempt limits.

export async function unlockGalleryAction(
  input: unknown,
): Promise<ActionResult> {
  try {
    const { slug, pin } =
      typeof input === "object" && input !== null
        ? (input as Record<string, unknown>)
        : {};
    const ip = clientIpFromHeaders(await headers());
    const unlocked = await unlockGallery({ slug, pin }, { ip });

    // Setting the cookie re-renders the gallery page with access granted.
    (await cookies()).set(
      GALLERY_ACCESS_COOKIE,
      unlocked.token,
      galleryAccessCookieOptions(unlocked.slug, unlocked.maxAgeSeconds),
    );
    return { ok: true, data: undefined };
  } catch (error) {
    return actionError(error, "unlockGalleryAction");
  }
}

/** Forgets this browser's access to the gallery. */
export async function lockGalleryAction(slug: unknown): Promise<ActionResult> {
  try {
    const validSlug = parseGallerySlug(slug);
    (await cookies()).set(
      GALLERY_ACCESS_COOKIE,
      "",
      galleryAccessCookieOptions(validSlug, 0),
    );
    return { ok: true, data: undefined };
  } catch (error) {
    return actionError(error, "lockGalleryAction");
  }
}
