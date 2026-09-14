import "server-only";
import { env } from "@/env";
import { ForbiddenError, ValidationError } from "./errors";

const MAX_JSON_BODY_BYTES = 64 * 1024;

/** Responses carrying presigned URLs must never be cached anywhere. */
export const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

/**
 * CSRF defence for our JSON API: the request must come from the app's own
 * origin. Browsers always send Origin on cross-site POSTs, and a forged
 * JSON content type would require a CORS preflight we never approve.
 */
export function assertSameOrigin(request: Request): void {
  const origin = request.headers.get("origin");
  if (origin !== new URL(env.BETTER_AUTH_URL).origin) {
    throw new ForbiddenError("Cross-origin requests are not allowed.");
  }
}

/** Reads a small JSON body, rejecting other content types and oversized payloads. */
export async function readJsonBody(request: Request): Promise<unknown> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("application/json")) {
    throw new ValidationError("Expected a JSON request body.");
  }

  const declaredLength = Number(request.headers.get("content-length") ?? 0);
  if (declaredLength > MAX_JSON_BODY_BYTES) {
    throw new ValidationError("The request body is too large.");
  }

  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_JSON_BODY_BYTES) {
    throw new ValidationError("The request body is too large.");
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ValidationError("The request body is not valid JSON.");
  }
}
