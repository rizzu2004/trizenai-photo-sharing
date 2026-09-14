import { requireApiUser } from "@/server/auth/session";
import { errorResponse } from "@/server/errors";
import {
  assertSameOrigin,
  NO_STORE_HEADERS,
  readJsonBody,
} from "@/server/http";
import { createUploadBatch } from "@/server/services/uploads";

/**
 * Step 1 of an upload: reserve storage for up to 50 photos and return
 * presigned PUT URLs. All checks live in the service.
 */
export async function POST(
  request: Request,
  context: RouteContext<"/api/events/[eventId]/uploads">,
) {
  try {
    assertSameOrigin(request);
    const user = await requireApiUser();
    const { eventId } = await context.params;
    const body = await readJsonBody(request);

    const result = await createUploadBatch(user, eventId, body);
    return Response.json(result, { status: 201, headers: NO_STORE_HEADERS });
  } catch (error) {
    return errorResponse(error, "POST /api/events/[eventId]/uploads");
  }
}
