import type { NextConfig } from "next";

// Baseline security headers for every response. A Content-Security-Policy
// (which must allow the R2 storage host) is added in the hardening pass.
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), browsing-topics=()",
  },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  logging: {
    // Development logs print every Server Action call with its arguments by
    // default, which would write passwords (e.g. a new team member's) to the
    // terminal. Secrets must never reach logs.
    serverFunctions: false,
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
