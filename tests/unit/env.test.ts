import { describe, expect, it } from "vitest";
import { parseServerEnv, R2_VARIABLES, resolveStorageDriver } from "@/env";

const valid = {
  NODE_ENV: "production",
  STORAGE_DRIVER: "r2",
  DATABASE_URL: "postgresql://user:pass@db.example.com:6543/postgres",
  BETTER_AUTH_SECRET: "a".repeat(32),
  BETTER_AUTH_URL: "https://photos.example.com",
  // Obviously fake storage values, shaped like the real ones.
  R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
  R2_ACCESS_KEY_ID: "fedcba9876543210fedcba9876543210",
  R2_SECRET_ACCESS_KEY: "s".repeat(64),
  R2_BUCKET: "example-photos",
};

describe("parseServerEnv", () => {
  it("accepts a complete configuration", () => {
    expect(parseServerEnv(valid)).toEqual({ ...valid, storageDriver: "r2" });
  });

  it("defaults NODE_ENV to development", () => {
    expect(parseServerEnv({ ...valid, NODE_ENV: undefined }).NODE_ENV).toBe(
      "development",
    );
  });

  it("rejects a missing database URL", () => {
    expect(() => parseServerEnv({ ...valid, DATABASE_URL: undefined })).toThrow(
      /DATABASE_URL/,
    );
  });

  it("rejects a non-postgres database URL", () => {
    expect(() =>
      parseServerEnv({ ...valid, DATABASE_URL: "mysql://u:p@h/db" }),
    ).toThrow(/DATABASE_URL/);
  });

  it("rejects a short auth secret without echoing it", () => {
    const secret = "too-short-secret";
    let message = "";
    try {
      parseServerEnv({ ...valid, BETTER_AUTH_SECRET: secret });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/BETTER_AUTH_SECRET/);
    expect(message).not.toContain(secret);
  });

  it("treats an empty DATABASE_CA_CERT as unset", () => {
    expect(
      parseServerEnv({ ...valid, DATABASE_CA_CERT: "" }).DATABASE_CA_CERT,
    ).toBeUndefined();
  });

  it("accepts a PEM CA certificate and rejects anything else", () => {
    const pem = "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----";
    expect(
      parseServerEnv({ ...valid, DATABASE_CA_CERT: pem }).DATABASE_CA_CERT,
    ).toBe(pem);
    expect(() =>
      parseServerEnv({ ...valid, DATABASE_CA_CERT: "not-a-certificate" }),
    ).toThrow(/DATABASE_CA_CERT/);
  });

  it.each(R2_VARIABLES)("requires %s when the driver is r2", (key) => {
    expect(() => parseServerEnv({ ...valid, [key]: undefined })).toThrow(
      new RegExp(key),
    );
  });

  it("rejects malformed storage settings without echoing them", () => {
    const pastedUrl = "https://0123456789abcdef.r2.cloudflarestorage.com";
    let message = "";
    try {
      parseServerEnv({
        ...valid,
        R2_ACCOUNT_ID: pastedUrl,
        R2_SECRET_ACCESS_KEY: "short-secret-value",
        R2_BUCKET: "Invalid_Bucket",
      });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/R2_ACCOUNT_ID/);
    expect(message).toMatch(/R2_SECRET_ACCESS_KEY/);
    expect(message).toMatch(/R2_BUCKET/);
    expect(message).not.toContain(pastedUrl);
    expect(message).not.toContain("short-secret-value");
  });

  it("rejects an auth URL with a trailing slash", () => {
    expect(() =>
      parseServerEnv({
        ...valid,
        BETTER_AUTH_URL: "https://photos.example.com/",
      }),
    ).toThrow(/BETTER_AUTH_URL/);
  });
});

describe("storage driver", () => {
  /** A local checkout: no cloud credentials anywhere. */
  const local = {
    DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/snaps",
    BETTER_AUTH_SECRET: "a".repeat(32),
    BETTER_AUTH_URL: "http://localhost:3000",
  };

  it("defaults to local, so R2 is never implicit", () => {
    expect(resolveStorageDriver({})).toBe("local");
  });

  it("always honours an explicit driver", () => {
    expect(resolveStorageDriver({ STORAGE_DRIVER: "local" })).toBe("local");
    expect(resolveStorageDriver({ STORAGE_DRIVER: "r2" })).toBe("r2");
  });

  it("never falls back to R2, not even in production", () => {
    // A deployment that forgets STORAGE_DRIVER stores locally (and is warned
    // about it) rather than reaching for a bucket it was not told to use.
    expect(
      parseServerEnv({ ...local, NODE_ENV: "production" }).storageDriver,
    ).toBe("local");
  });

  it("parses a local configuration that has no R2 credentials at all", () => {
    const parsed = parseServerEnv({ ...local, NODE_ENV: "development" });
    expect(parsed.storageDriver).toBe("local");
    for (const key of R2_VARIABLES) expect(parsed[key]).toBeUndefined();
  });

  it("never silently uses R2: selecting it without credentials fails", () => {
    expect(() =>
      parseServerEnv({
        ...local,
        NODE_ENV: "development",
        STORAGE_DRIVER: "r2",
      }),
    ).toThrow(/R2_ACCOUNT_ID/);
  });

  it("lets production opt out of R2 without credentials", () => {
    expect(
      parseServerEnv({
        ...local,
        NODE_ENV: "production",
        STORAGE_DRIVER: "local",
      }).storageDriver,
    ).toBe("local");
  });

  it("treats a blank driver as unset and rejects an unknown one", () => {
    expect(
      parseServerEnv({ ...local, NODE_ENV: "development", STORAGE_DRIVER: "" })
        .storageDriver,
    ).toBe("local");
    expect(() => parseServerEnv({ ...local, STORAGE_DRIVER: "s3" })).toThrow(
      /STORAGE_DRIVER/,
    );
  });

  it("treats a blank storage directory as unset", () => {
    expect(
      parseServerEnv({ ...local, LOCAL_STORAGE_DIR: "" }).LOCAL_STORAGE_DIR,
    ).toBeUndefined();
    expect(
      parseServerEnv({ ...local, LOCAL_STORAGE_DIR: "/tmp/snaps" })
        .LOCAL_STORAGE_DIR,
    ).toBe("/tmp/snaps");
  });
});
