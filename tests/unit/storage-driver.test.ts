import { afterEach, describe, expect, it, vi } from "vitest";
import type { ServerEnv } from "@/env";

/**
 * `getStorage()` is the only place a storage backend is chosen, so these tests
 * pin down the rule that matters: R2 is never used unless it was asked for by
 * name.
 */

const BASE_ENV = {
  NODE_ENV: "development",
  DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/snaps",
  BETTER_AUTH_SECRET: "a".repeat(32),
  BETTER_AUTH_URL: "http://localhost:3000",
} as const;

/** Loads a fresh copy of the storage module with the given environment. */
async function loadStorage(overrides: Partial<ServerEnv>) {
  vi.resetModules();
  vi.doMock("@/env", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/env")>();
    const env = {
      ...BASE_ENV,
      ...overrides,
      storageDriver: actual.resolveStorageDriver(overrides),
    };
    return { ...actual, env };
  });
  const r2 = await import("@/server/storage/r2");
  const createR2Storage = vi.spyOn(r2, "createR2Storage");
  const storage = await import("@/server/storage");
  return { storage, createR2Storage };
}

afterEach(() => {
  vi.doUnmock("@/env");
  vi.restoreAllMocks();
  vi.resetModules();
});

describe("getStorage", () => {
  it("signs uploads and views for the private Supabase bucket", async () => {
    const { storage, createR2Storage } = await loadStorage({
      STORAGE_DRIVER: "supabase",
      SUPABASE_PROJECT_REF: "a".repeat(20),
      SUPABASE_REGION: "ap-northeast-1",
      SUPABASE_BUCKET: "snaps-photos",
      SUPABASE_ACCESS_KEY_ID: "test",
      SUPABASE_SECRET_ACCESS_KEY: "fake-secret",
    });
    const client = storage.getStorage();
    const key = "events/e1/photos/p1";
    const upload = new URL(
      await client.presignPut(key, {
        contentType: "image/jpeg",
        contentLength: 128,
        expiresInSeconds: 60,
      }),
    );
    const view = new URL(
      await client.presignGet(key, { expiresInSeconds: 60 }),
    );
    expect(upload.origin).toBe(
      "https://aaaaaaaaaaaaaaaaaaaa.storage.supabase.co",
    );
    expect(upload.pathname).toBe("/storage/v1/s3/snaps-photos/" + key);
    expect(view.pathname).toBe(upload.pathname);
    expect(upload.searchParams.get("X-Amz-SignedHeaders")).toContain(
      "content-length;content-type",
    );
    expect(view.searchParams.get("X-Amz-Signature")).toBeTruthy();
    expect(createR2Storage).not.toHaveBeenCalled();
  }, 30_000);

  it("uses the filesystem when no driver is configured", async () => {
    const { storage, createR2Storage } = await loadStorage({});

    const client = storage.getStorage();
    const url = await client.presignGet("events/e1/photos/p1", {
      expiresInSeconds: 60,
    });

    expect(url).toContain("/api/local-storage/events/e1/photos/p1");
    // The decisive assertion: no R2 client was ever constructed.
    expect(createR2Storage).not.toHaveBeenCalled();
  });

  it("caches the client", async () => {
    const { storage } = await loadStorage({});
    expect(storage.getStorage()).toBe(storage.getStorage());
  });

  it("honours LOCAL_STORAGE_DIR", async () => {
    const { storage } = await loadStorage({
      LOCAL_STORAGE_DIR: "tmp/photos-elsewhere",
    });
    expect(storage.localStorageRoot().replaceAll("\\", "/")).toContain(
      "tmp/photos-elsewhere",
    );
  });

  it("does not reach for R2 in production either, but says so", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { storage, createR2Storage } = await loadStorage({
      NODE_ENV: "production",
    });

    storage.getStorage();

    expect(createR2Storage).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0]![0]).toContain("STORAGE_DRIVER");
  });

  it("stays quiet when the local driver was chosen on purpose", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { storage } = await loadStorage({
      NODE_ENV: "production",
      STORAGE_DRIVER: "local",
    });

    storage.getStorage();
    expect(warn).not.toHaveBeenCalled();
  });

  it("uses R2 only when it is named, and only with credentials", async () => {
    const r2Env = {
      STORAGE_DRIVER: "r2",
      R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
      R2_ACCESS_KEY_ID: "fedcba9876543210fedcba9876543210",
      R2_SECRET_ACCESS_KEY: "s".repeat(64),
      R2_BUCKET: "example-photos",
    } as const;

    const configured = await loadStorage(r2Env);
    configured.storage.getStorage();
    expect(configured.createR2Storage).toHaveBeenCalledOnce();

    const { storage, createR2Storage } = await loadStorage({
      STORAGE_DRIVER: "r2",
    });
    expect(() => storage.getStorage()).toThrow(/R2_ACCOUNT_ID/);
    expect(createR2Storage).not.toHaveBeenCalled();
  });
});
