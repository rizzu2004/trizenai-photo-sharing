import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { mkdir, open, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { StorageClient, StoredObjectInfo } from "./index";

/**
 * Filesystem storage for local development and demos, so the app runs with no
 * cloud account at all. It implements exactly the same `StorageClient`
 * contract as the R2 adapter, including the guarantee that matters most: a
 * presigned PUT accepts only the exact content type and byte length that was
 * signed, so `completeUploads` keeps rejecting spoofed or resized files.
 *
 * A browser cannot PUT to a file path, so presigned URLs point back at this
 * app (`/api/local-storage/<key>`) carrying an HMAC signature. Objects are
 * served only through that route, and only with a valid, unexpired signature:
 * the directory itself is never exposed.
 */

/** Same shape the server builds in `photoStorageKey`. */
const KEY_SEGMENT = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_KEY_SEGMENTS = 8;
/** Content type of a stored object, next to the object itself. */
const TYPE_SUFFIX = ".type";
const MAX_CONTENT_TYPE_LENGTH = 100;

export const LOCAL_STORAGE_ROUTE = "/api/local-storage";

export type LocalStorageConfig = {
  /** Directory the objects live in. */
  rootDir: string;
  /** Origin the signed URLs point at, e.g. `http://localhost:3000`. */
  baseUrl: string;
  /** HMAC key, derived per purpose in `@/server/secrets`. */
  signingKey: Buffer;
};

export type SignedUrlFields = {
  method: "GET" | "PUT";
  key: string;
  contentType?: string;
  contentLength?: number;
  expiresAt: number;
};

/**
 * Keys are built server-side from ids we generated. Anything else — traversal,
 * absolute paths, separators, drive letters, encoded dots — is rejected here
 * before it can reach the filesystem.
 */
export function isValidStorageKey(key: string): boolean {
  const segments = key.split("/");
  return (
    segments.length > 0 &&
    segments.length <= MAX_KEY_SEGMENTS &&
    segments.every((segment) => KEY_SEGMENT.test(segment))
  );
}

/** The object's path inside `rootDir`, or null if the key is not well-formed. */
export function resolveObjectPath(rootDir: string, key: string): string | null {
  if (!isValidStorageKey(key)) return null;

  // The regex already excludes "." , ".." and separators, but resolve and
  // compare anyway: nothing may escape the storage root.
  const root = path.resolve(rootDir);
  const resolved = path.resolve(root, ...key.split("/"));
  const prefix = root.endsWith(path.sep) ? root : root + path.sep;
  return resolved.startsWith(prefix) ? resolved : null;
}

function canonicalString(fields: SignedUrlFields): string {
  return [
    fields.method,
    fields.key,
    fields.contentType ?? "",
    fields.contentLength ?? "",
    fields.expiresAt,
  ].join("\n");
}

export function signFields(
  signingKey: Buffer,
  fields: SignedUrlFields,
): string {
  return createHmac("sha256", signingKey)
    .update(canonicalString(fields))
    .digest("base64url");
}

export type VerifyResult =
  | { ok: true; fields: SignedUrlFields }
  | {
      ok: false;
      reason: "invalid-key" | "malformed" | "expired" | "bad-signature";
    };

/**
 * Checks a request against its signature. Every signed value is part of the
 * HMAC, so changing the key, type, length or expiry invalidates it.
 */
export function verifySignedRequest(
  signingKey: Buffer,
  input: {
    method: "GET" | "PUT";
    key: string;
    params: URLSearchParams;
    nowMs?: number;
  },
): VerifyResult {
  const { method, key, params } = input;
  const now = input.nowMs ?? Date.now();

  if (!isValidStorageKey(key)) return { ok: false, reason: "invalid-key" };

  const signature = params.get("sig");
  const expiresAt = Number(params.get("exp"));
  if (!signature || !Number.isSafeInteger(expiresAt) || expiresAt <= 0) {
    return { ok: false, reason: "malformed" };
  }

  const rawType = params.get("ct");
  const rawLength = params.get("len");
  let contentType: string | undefined;
  let contentLength: number | undefined;

  if (method === "PUT") {
    contentLength = Number(rawLength);
    contentType = rawType ?? undefined;
    if (
      !contentType ||
      contentType.length > MAX_CONTENT_TYPE_LENGTH ||
      !Number.isSafeInteger(contentLength) ||
      contentLength <= 0
    ) {
      return { ok: false, reason: "malformed" };
    }
  } else if (rawType !== null || rawLength !== null) {
    // A GET signature never covers these, so refuse rather than ignore them.
    return { ok: false, reason: "malformed" };
  }

  const fields: SignedUrlFields = {
    method,
    key,
    contentType,
    contentLength,
    expiresAt,
  };
  const expected = Buffer.from(signFields(signingKey, fields), "base64url");
  const given = Buffer.from(signature, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return { ok: false, reason: "bad-signature" };
  }
  // Checked last so an expired URL cannot be used as a signature oracle.
  if (expiresAt * 1000 <= now) return { ok: false, reason: "expired" };

  return { ok: true, fields };
}

function buildUrl(config: LocalStorageConfig, fields: SignedUrlFields): string {
  const url = new URL(
    `${LOCAL_STORAGE_ROUTE}/${fields.key}`,
    `${config.baseUrl}/`,
  );
  url.searchParams.set("exp", String(fields.expiresAt));
  if (fields.method === "PUT") {
    url.searchParams.set("ct", fields.contentType!);
    url.searchParams.set("len", String(fields.contentLength));
  }
  url.searchParams.set("sig", signFields(config.signingKey, fields));
  return url.toString();
}

/** Writes an object and remembers its content type. Used by the route and the seed. */
export async function putObject(
  rootDir: string,
  key: string,
  body: Uint8Array,
  contentType: string,
): Promise<void> {
  const objectPath = resolveObjectPath(rootDir, key);
  if (!objectPath) throw new Error("Refusing to write an invalid storage key");
  await mkdir(path.dirname(objectPath), { recursive: true });
  await writeFile(objectPath, body);
  await writeFile(objectPath + TYPE_SUFFIX, contentType, "utf8");
}

const missing = (error: unknown) =>
  (error as NodeJS.ErrnoException)?.code === "ENOENT";

/** Reads a whole object with its content type, or null if it does not exist. */
export async function readObject(
  rootDir: string,
  key: string,
): Promise<{ body: Buffer; contentType: string } | null> {
  const objectPath = resolveObjectPath(rootDir, key);
  if (!objectPath) return null;

  let body: Buffer;
  try {
    body = await readFile(/*turbopackIgnore: true*/ objectPath);
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }

  let contentType = "application/octet-stream";
  try {
    contentType = (await readFile(objectPath + TYPE_SUFFIX, "utf8")).trim();
  } catch (error) {
    if (!missing(error)) throw error;
  }
  return { body, contentType };
}

export function createLocalStorage(config: LocalStorageConfig): StorageClient {
  const expiry = (seconds: number) =>
    Math.floor(Date.now() / 1000) + Math.max(1, Math.floor(seconds));

  const objectPathOrThrow = (key: string) => {
    const objectPath = resolveObjectPath(config.rootDir, key);
    if (!objectPath) throw new Error("Refusing to use an invalid storage key");
    return objectPath;
  };

  return {
    async presignPut(key, { contentType, contentLength, expiresInSeconds }) {
      objectPathOrThrow(key);
      return buildUrl(config, {
        method: "PUT",
        key,
        contentType,
        contentLength,
        expiresAt: expiry(expiresInSeconds),
      });
    },

    async presignGet(key, { expiresInSeconds }) {
      objectPathOrThrow(key);
      return buildUrl(config, {
        method: "GET",
        key,
        expiresAt: expiry(expiresInSeconds),
      });
    },

    async head(key): Promise<StoredObjectInfo | null> {
      const objectPath = objectPathOrThrow(key);
      try {
        const info = await stat(/*turbopackIgnore: true*/ objectPath);
        let contentType: string | null = null;
        try {
          contentType = (
            await readFile(objectPath + TYPE_SUFFIX, "utf8")
          ).trim();
        } catch (error) {
          if (!missing(error)) throw error;
        }
        return { size: info.size, contentType };
      } catch (error) {
        if (missing(error)) return null;
        throw error;
      }
    },

    async readRange(key, length) {
      const objectPath = objectPathOrThrow(key);
      let file;
      try {
        file = await open(/*turbopackIgnore: true*/ objectPath, "r");
      } catch (error) {
        if (missing(error)) return null;
        throw error;
      }
      try {
        const buffer = Buffer.alloc(Math.max(0, length));
        const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
        return new Uint8Array(buffer.subarray(0, bytesRead));
      } finally {
        await file.close();
      }
    },

    async delete(key) {
      const objectPath = objectPathOrThrow(key);
      await rm(objectPath, { force: true });
      await rm(objectPath + TYPE_SUFFIX, { force: true });
    },
  };
}
