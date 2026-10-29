import { env } from "@/env";
import { MAX_UPLOAD_BYTES } from "@/lib/validation/upload";
import { appSubkey } from "@/server/secrets";
import { localStorageRoot } from "@/server/storage";
import {
  putObject,
  readObject,
  verifySignedRequest,
} from "@/server/storage/local";

/**
 * The local storage driver's object endpoint: the stand-in for R2's presigned
 * URLs when running without a cloud bucket.
 *
 * This is not an application endpoint and carries no session: the HMAC
 * signature in the URL *is* the authorization, exactly as with R2.
 * Authorization decisions happen in the service layer before any URL is
 * signed, and nothing is written or served without a valid, unexpired
 * signature over the key, type, length and expiry.
 */

const notFound = () => new Response("Not found", { status: 404 });
const forbidden = () => new Response("Forbidden", { status: 403 });

/** The route exists only for the local driver. */
const disabled = () => env.storageDriver !== "local";

export async function PUT(
  request: Request,
  context: RouteContext<"/api/local-storage/[...key]">,
) {
  if (disabled()) return notFound();

  const { key } = await context.params;
  const storageKey = key.join("/");
  const verified = verifySignedRequest(appSubkey("local-storage-url"), {
    method: "PUT",
    key: storageKey,
    params: new URL(request.url).searchParams,
  });
  if (!verified.ok) return forbidden();

  const contentType = verified.fields.contentType!;
  const contentLength = verified.fields.contentLength!;
  // The signed length is what the service reserved against the storage budget.
  if (contentLength > MAX_UPLOAD_BYTES) return forbidden();

  // The browser must send exactly the type that was signed, as R2 requires.
  const sentType = (request.headers.get("content-type") ?? "")
    .split(";")[0]!
    .trim()
    .toLowerCase();
  if (sentType !== contentType.toLowerCase()) return forbidden();

  const declaredLength = request.headers.get("content-length");
  if (declaredLength !== null && Number(declaredLength) !== contentLength) {
    return forbidden();
  }

  // Trust the body, not the header: the bytes actually received must match.
  const body = new Uint8Array(await request.arrayBuffer());
  if (body.byteLength !== contentLength) return forbidden();

  await putObject(localStorageRoot(), storageKey, body, contentType);
  return new Response(null, {
    status: 200,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function GET(
  request: Request,
  context: RouteContext<"/api/local-storage/[...key]">,
) {
  if (disabled()) return notFound();

  const { key } = await context.params;
  const storageKey = key.join("/");
  const verified = verifySignedRequest(appSubkey("local-storage-url"), {
    method: "GET",
    key: storageKey,
    params: new URL(request.url).searchParams,
  });
  if (!verified.ok) return forbidden();

  const object = await readObject(localStorageRoot(), storageKey);
  if (!object) return notFound();

  return new Response(new Uint8Array(object.body), {
    headers: {
      "Content-Type": object.contentType,
      "Content-Length": String(object.body.byteLength),
      // Matches the signed URL's lifetime; never a shared cache.
      "Cache-Control": "private, max-age=3600",
      // Object bytes are never markup: stop any sniffing.
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": "inline",
    },
  });
}
