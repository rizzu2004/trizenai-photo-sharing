const PLACEHOLDER_ORIGIN = "http://placeholder.invalid";

/**
 * Returns `target` only if it is a same-origin relative path, otherwise
 * `fallback`. Prevents open redirects via `?next=` parameters
 * (e.g. `//evil.example`, `https://evil.example`, `/\evil.example`).
 */
export function safeRedirectPath(
  target: string | null | undefined,
  fallback = "/dashboard",
): string {
  if (!target || !target.startsWith("/") || target.startsWith("//")) {
    return fallback;
  }
  if (target.includes("\\")) {
    return fallback;
  }
  try {
    const url = new URL(target, PLACEHOLDER_ORIGIN);
    if (url.origin !== PLACEHOLDER_ORIGIN) return fallback;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return fallback;
  }
}
