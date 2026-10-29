import "server-only";
import { hkdfSync } from "node:crypto";
import { env } from "@/env";

export type SubkeyPurpose =
  "gallery-access-token" | "client-address" | "local-storage-url";

/**
 * A 256-bit key for one purpose, derived from the master secret with
 * HKDF-SHA256. Each purpose gets an independent key, so a value made for one
 * purpose (a gallery access token, say) can never be valid for another, and
 * no additional secret has to be configured. Rotating BETTER_AUTH_SECRET
 * rotates every derived key, which signs customers out of galleries too.
 */
export function deriveSubkey(
  masterSecret: string,
  purpose: SubkeyPurpose,
): Buffer {
  return Buffer.from(hkdfSync("sha256", masterSecret, "snaps", purpose, 32));
}

const subkeys = new Map<SubkeyPurpose, Buffer>();

/** The app's derived key for `purpose`, computed once per process. */
export function appSubkey(purpose: SubkeyPurpose): Buffer {
  let key = subkeys.get(purpose);
  if (!key) {
    key = deriveSubkey(env.BETTER_AUTH_SECRET, purpose);
    subkeys.set(purpose, key);
  }
  return key;
}
