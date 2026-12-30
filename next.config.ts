import type { NextConfig } from "next";

const isDevelopment = process.env.NODE_ENV === "development";
const projectRef = process.env.SUPABASE_PROJECT_REF;
const storageOrigin =
  process.env.STORAGE_DRIVER === "supabase" &&
  projectRef?.match(/^[a-z0-9]{20}$/)
    ? `https://${projectRef}.storage.supabase.co`
    : "https://*.r2.cloudflarestorage.com";

/**
 * Baseline Content-Security-Policy.
 *
 * - Scripts and styles only from this origin. Next.js inlines its bootstrap
 *   scripts, so 'unsafe-inline' is needed without per-request nonces (which
 *   would force every page to render dynamically). Development also needs
 *   'unsafe-eval' for React's debugging tools.
 * - Photos are displayed from, and uploaded straight to, Cloudflare R2
 *   through presigned URLs. The R2 host is allowed by wildcard so the
 *   account id (part of the hostname) is not published in every response.
 * - No plugins, no framing, no foreign form targets or base URLs.
 */
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDevelopment ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: ${storageOrigin}`,
  `connect-src 'self' ${storageOrigin}`,
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains",
  },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), browsing-topics=()",
  },
];

/**
 * Customer galleries are private: keep them out of search engines and never
 * leak the share link in a Referer header.
 */
const galleryHeaders = [
  { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
  { key: "Referrer-Policy", value: "no-referrer" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  logging: {
    // Development logs print every Server Action call with its arguments by
    // default, which would write passwords (e.g. a new team member's) and
    // gallery PINs to the terminal. Secrets must never reach logs.
    serverFunctions: false,
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // Listed last so its Referrer-Policy overrides the default above.
      { source: "/gallery/:path*", headers: galleryHeaders },
    ];
  },
};

export default nextConfig;
