import { requireApiUser } from "@/server/auth/session";
import { errorResponse } from "@/server/errors";
import {
  assertSameOrigin,
  NO_STORE_HEADERS,
  readJsonBody,
} from "@/server/http";
import { completeUploads } from "@/server/services/uploads";

/**
 * Step 2 of an upload: verify the stored objects and mark them uploaded.
 * Returns a per-photo result so one bad file does not fail the batch.
 */
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await requireApiUser();
    const body = await readJsonBody(request);

    const result = await completeUploads(user, body);
    return Response.json(result, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return errorResponse(error, "POST /api/photos/complete");
  }
}
