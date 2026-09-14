import { describe, expect, it } from "vitest";
import { parseServerEnv } from "@/env";

const valid = {
  NODE_ENV: "production",
  DATABASE_URL: "postgresql://user:pass@db.example.com:6543/postgres",
  BETTER_AUTH_SECRET: "a".repeat(32),
  BETTER_AUTH_URL: "https://photos.example.com",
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

  it("rejects an auth URL with a trailing slash", () => {
    expect(() =>
      parseServerEnv({
        ...valid,
        BETTER_AUTH_URL: "https://photos.example.com/",
      }),
    ).toThrow(/BETTER_AUTH_URL/);
  });
});
