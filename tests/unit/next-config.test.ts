import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";

describe("next.config", () => {
  it("never logs Server Action arguments (they can contain passwords)", () => {
    expect(nextConfig.logging).not.toBe(undefined);
    expect(nextConfig.logging && nextConfig.logging.serverFunctions).toBe(
      false,
    );
  });

  it("hides the framework banner and sends baseline security headers", async () => {
    expect(nextConfig.poweredByHeader).toBe(false);
    const rules = await nextConfig.headers!();
    const headers = Object.fromEntries(
      rules[0]!.headers.map(({ key, value }) => [key, value]),
    );
    expect(headers).toMatchObject({
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "strict-origin-when-cross-origin",
    });
  });
});
