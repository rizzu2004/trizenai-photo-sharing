import "server-only";
import path from "node:path";
import { env, R2_VARIABLES } from "@/env";
import { appSubkey } from "@/server/secrets";
import { createLocalStorage } from "./local";
import { createR2Storage, createS3Storage } from "./r2";

/** How long a browser may use a presigned upload URL. */
export const UPLOAD_URL_TTL_SECONDS = 10 * 60;
/** How long a presigned view URL stays valid. */
export const VIEW_URL_TTL_SECONDS = 60 * 60;

export type StoredObjectInfo = {
  size: number;
  contentType: string | null;
};

/**
 * The only storage operations the app needs. The R2 implementation is used
 * at runtime; tests use the in-memory FakeStorage so they never touch (or
 * pay for) real object storage.
 */
export interface StorageClient {
  /**
   * A URL the browser can PUT exactly one object to. The content type and
   * length are signed, so storage rejects any other size or type.
   */
  presignPut(
    key: string,
    options: {
      contentType: string;
      contentLength: number;
      expiresInSeconds: number;
    },
  ): Promise<string>;
  /** A short-lived URL to view a private object. */
  presignGet(
    key: string,
    options: { expiresInSeconds: number },
  ): Promise<string>;
  /** Object size and type, or null if it does not exist. */
  head(key: string): Promise<StoredObjectInfo | null>;
  /** The first `length` bytes of the object, or null if it does not exist. */
  readRange(key: string, length: number): Promise<Uint8Array | null>;
  /** Deletes the object. Deleting a missing object succeeds. */
  delete(key: string): Promise<void>;
}

/** Where the local driver keeps its files when nothing else is configured. */
export const DEFAULT_LOCAL_STORAGE_DIR = ".storage";

export function localStorageRoot(): string {
  // The directory is read at runtime, so the bundler must not treat it as a
  // build-time asset path: tracing it would pull the whole project into the
  // server output.
  return path.resolve(
    /*turbopackIgnore: true*/ process.cwd(),
    env.LOCAL_STORAGE_DIR ?? DEFAULT_LOCAL_STORAGE_DIR,
  );
}

let storage: StorageClient | undefined;

/** Lazily construct only the selected storage driver. */
export function getStorage(): StorageClient {
  storage ??= createStorage();
  return storage;
}

function createStorage(): StorageClient {
  if (env.storageDriver === "local") {
    if (env.NODE_ENV === "production" && !env.STORAGE_DRIVER) {
      // Never fall back to a cloud bucket, but do not let a deployment store
      // photos on a disk that disappears without saying so.
      console.warn(
        JSON.stringify({
          level: "warn",
          context: "storage.createStorage",
          message:
            "STORAGE_DRIVER is not set: using local filesystem storage in production. Choose supabase or r2 for durable storage.",
        }),
      );
    }
    return createLocalStorage({
      rootDir: localStorageRoot(),
      baseUrl: env.BETTER_AUTH_URL,
      signingKey: appSubkey("local-storage-url"),
    });
  }

  if (env.storageDriver === "supabase") {
    return createS3Storage({
      endpoint: `https://${env.SUPABASE_PROJECT_REF}.storage.supabase.co/storage/v1/s3`,
      region: env.SUPABASE_REGION!,
      forcePathStyle: true,
      accessKeyId: env.SUPABASE_ACCESS_KEY_ID!,
      secretAccessKey: env.SUPABASE_SECRET_ACCESS_KEY!,
      bucket: env.SUPABASE_BUCKET!,
    });
  }

  const missing = R2_VARIABLES.filter((name) => !env[name]);
  if (missing.length > 0) {
    throw new Error(
      `The "r2" storage driver needs ${missing.join(", ")} to be set.`,
    );
  }
  return createR2Storage({
    accountId: env.R2_ACCOUNT_ID!,
    accessKeyId: env.R2_ACCESS_KEY_ID!,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY!,
    bucket: env.R2_BUCKET!,
  });
}
