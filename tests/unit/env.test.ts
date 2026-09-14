import { describe, expect, it } from "vitest";
import { parseServerEnv } from "@/env";

const valid = {
  NODE_ENV: "production",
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
    expect(parseServerEnv(valid)).toEqual(valid);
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

  it.each([
    "R2_ACCOUNT_ID",
    "R2_ACCESS_KEY_ID",
    "R2_SECRET_ACCESS_KEY",
    "R2_BUCKET",
  ] as const)("requires %s", (key) => {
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
