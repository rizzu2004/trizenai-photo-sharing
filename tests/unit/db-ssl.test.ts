import { describe, expect, it } from "vitest";
import { databaseSslConfig } from "@/server/db";

const CA = "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----";
const remote = new URL(
  "postgresql://u:p@aws-0-region.pooler.supabase.com:6543/postgres",
);

describe("databaseSslConfig", () => {
  it("verifies the server certificate when a CA certificate is configured", () => {
    expect(databaseSslConfig(remote, CA)).toEqual({
      ca: CA,
      rejectUnauthorized: true,
    });
  });

  it("still encrypts remote connections without a CA certificate", () => {
    expect(databaseSslConfig(remote)).toEqual({ rejectUnauthorized: false });
  });

  it.each(["localhost", "127.0.0.1", "[::1]"])(
    "does not use TLS for the local database at %s",
    (host) => {
      expect(
        databaseSslConfig(new URL(`postgresql://u:p@${host}:5432/db`), CA),
      ).toBe(false);
    },
  );

  it("leaves an explicit sslmode in the URL to node-postgres", () => {
    const url = new URL(`${remote.toString()}?sslmode=verify-full`);
    expect(databaseSslConfig(url, CA)).toBeUndefined();
  });
});
