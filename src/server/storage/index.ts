import "server-only";
import { env } from "@/env";
import { createR2Storage } from "./r2";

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

let r2Storage: StorageClient | undefined;

/** The app's storage client (Cloudflare R2), created on first use. */
export function getStorage(): StorageClient {
  r2Storage ??= createR2Storage({
    accountId: env.R2_ACCOUNT_ID,
    accessKeyId: env.R2_ACCESS_KEY_ID,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY,
    bucket: env.R2_BUCKET,
  });
  return r2Storage;
}
