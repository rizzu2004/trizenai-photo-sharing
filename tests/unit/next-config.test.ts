import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";

async function headersFor(source: string) {
  const rules = await nextConfig.headers!();
  const rule = rules.find((candidate) => candidate.source === source);
  return Object.fromEntries(
    (rule?.headers ?? []).map(({ key, value }) => [key, value]),
  );
}

describe("next.config", () => {
  it("never logs Server Action arguments (they can contain passwords and PINs)", () => {
    expect(nextConfig.logging).not.toBe(undefined);
    expect(nextConfig.logging && nextConfig.logging.serverFunctions).toBe(
      false,
    );
  });

  it("hides the framework banner and sends baseline security headers", async () => {
    expect(nextConfig.poweredByHeader).toBe(false);
    expect(await headersFor("/:path*")).toMatchObject({
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Cross-Origin-Opener-Policy": "same-origin",
    });
  });

  describe("Content-Security-Policy", () => {
    const directives = async () =>
      Object.fromEntries(
        (await headersFor("/:path*"))
          ["Content-Security-Policy"]!.split(";")
          .map((directive) => directive.trim().split(/\s+/))
          .map(([name, ...values]) => [name!, values]),
      );

    it("locks down framing, plugins, base URLs and form targets", async () => {
      expect(await directives()).toMatchObject({
        "default-src": ["'self'"],
        "object-src": ["'none'"],
        "base-uri": ["'self'"],
        "form-action": ["'self'"],
        "frame-ancestors": ["'none'"],
      });
    });

    it("allows private-storage photos and uploads, and nothing else external", async () => {
      const csp = await directives();
      expect(csp["img-src"]).toContain("https://*.r2.cloudflarestorage.com");
      expect(csp["connect-src"]).toEqual([
        "'self'",
        "https://*.r2.cloudflarestorage.com",
      ]);
      expect(csp["script-src"]).not.toContain("*");
    });

    it("does not allow eval outside development", async () => {
      expect((await directives())["script-src"]).not.toContain("'unsafe-eval'");
    });

    it("does not publish the storage account id", async () => {
      const csp = (await headersFor("/:path*"))["Content-Security-Policy"]!;
      expect(csp).not.toMatch(
        /https:\/\/[a-z0-9]{16,}\.r2\.cloudflarestorage\.com/,
      );
    });
  });

  it("keeps customer galleries out of search engines and Referer headers", async () => {
    const rules = await nextConfig.headers!();
    expect(rules.at(-1)?.source).toBe("/gallery/:path*");
    expect(await headersFor("/gallery/:path*")).toEqual({
      "X-Robots-Tag": "noindex, nofollow, noarchive",
      "Referrer-Policy": "no-referrer",
    });
  });
});
