"use server";

import { revalidatePath } from "next/cache";
import { requireApiUser } from "@/server/auth/session";
import { actionError, type ActionResult } from "@/server/errors";
import { deletePhoto } from "@/server/services/photos";
import {
  assignMemberToEvent,
  removeMemberFromEvent,
} from "@/server/services/team";

export async function assignMemberAction(
  input: unknown,
): Promise<ActionResult> {
  try {
    const user = await requireApiUser();
    await assignMemberToEvent(user, input);
    revalidatePath("/events/[eventId]", "layout");
    return { ok: true, data: undefined };
  } catch (error) {
    return actionError(error, "assignMemberAction");
  }
}

export async function removeMemberAction(
  input: unknown,
): Promise<ActionResult> {
  try {
    const user = await requireApiUser();
    await removeMemberFromEvent(user, input);
    revalidatePath("/events/[eventId]", "layout");
    return { ok: true, data: undefined };
  } catch (error) {
    return actionError(error, "removeMemberAction");
  }
}

export async function deletePhotoAction(
  photoId: unknown,
): Promise<ActionResult> {
  try {
    const user = await requireApiUser();
    await deletePhoto(user, photoId);
    revalidatePath("/events/[eventId]", "layout");
    return { ok: true, data: undefined };
  } catch (error) {
    return actionError(error, "deletePhotoAction");
  }
}
