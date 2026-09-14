"use server";

import { revalidatePath } from "next/cache";
import { idSchema } from "@/lib/validation/common";
import { requireApiUser } from "@/server/auth/session";
import { actionError, type ActionResult } from "@/server/errors";
import { createEvent, updateEvent } from "@/server/services/events";
import { parseInput } from "@/server/validate";

// Server Actions are public POST endpoints: each one authenticates, and the
// service it calls authorizes and validates. Nothing here trusts the client.

export async function createEventAction(
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  try {
    const user = await requireApiUser();
    const event = await createEvent(user, input);
    revalidatePath("/dashboard");
    return { ok: true, data: event };
  } catch (error) {
    return actionError(error, "createEventAction");
  }
}

export async function updateEventAction(
  eventId: unknown,
  input: unknown,
): Promise<ActionResult> {
  try {
    const user = await requireApiUser();
    const id = parseInput(idSchema, eventId);
    await updateEvent(user, id, input);
    revalidatePath(`/events/${id}`, "layout");
    revalidatePath("/dashboard");
    return { ok: true, data: undefined };
  } catch (error) {
    return actionError(error, "updateEventAction");
  }
}
