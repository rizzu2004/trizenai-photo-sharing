"use server";

import { revalidatePath } from "next/cache";
import { requireApiUser } from "@/server/auth/session";
import { actionError, type ActionResult } from "@/server/errors";
import {
  clearPhotoSelection,
  publishGallery,
  selectAllUploadedPhotos,
  setGalleryPin,
  setPhotoSelection,
  unpublishGallery,
  updateGalleryTitle,
} from "@/server/services/gallery";

// Gallery management. Each action authenticates; the gallery service checks
// that the caller owns the event (team members get FORBIDDEN, everyone else
// NOT_FOUND) and validates the input.

const refreshEvent = () => revalidatePath("/events/[eventId]", "layout");

export async function setPhotoSelectionAction(
  input: unknown,
): Promise<ActionResult<{ selectedPhotoCount: number }>> {
  try {
    const user = await requireApiUser();
    const result = await setPhotoSelection(user, input);
    refreshEvent();
    return { ok: true, data: result };
  } catch (error) {
    return actionError(error, "setPhotoSelectionAction");
  }
}

export async function selectAllPhotosAction(
  input: unknown,
): Promise<ActionResult<{ selectedPhotoCount: number }>> {
  try {
    const user = await requireApiUser();
    const result = await selectAllUploadedPhotos(user, input);
    refreshEvent();
    return { ok: true, data: result };
  } catch (error) {
    return actionError(error, "selectAllPhotosAction");
  }
}

export async function clearSelectionAction(
  input: unknown,
): Promise<ActionResult> {
  try {
    const user = await requireApiUser();
    await clearPhotoSelection(user, input);
    refreshEvent();
    return { ok: true, data: undefined };
  } catch (error) {
    return actionError(error, "clearSelectionAction");
  }
}

/** Returns the new PIN once, so the admin can share it. It is never stored readably. */
export async function setGalleryPinAction(
  input: unknown,
): Promise<ActionResult<{ pin: string }>> {
  try {
    const user = await requireApiUser();
    const result = await setGalleryPin(user, input);
    refreshEvent();
    return { ok: true, data: result };
  } catch (error) {
    return actionError(error, "setGalleryPinAction");
  }
}

export async function publishGalleryAction(
  input: unknown,
): Promise<ActionResult> {
  try {
    const user = await requireApiUser();
    await publishGallery(user, input);
    refreshEvent();
    return { ok: true, data: undefined };
  } catch (error) {
    return actionError(error, "publishGalleryAction");
  }
}

export async function unpublishGalleryAction(
  input: unknown,
): Promise<ActionResult> {
  try {
    const user = await requireApiUser();
    await unpublishGallery(user, input);
    refreshEvent();
    return { ok: true, data: undefined };
  } catch (error) {
    return actionError(error, "unpublishGalleryAction");
  }
}

export async function updateGalleryTitleAction(
  input: unknown,
): Promise<ActionResult> {
  try {
    const user = await requireApiUser();
    await updateGalleryTitle(user, input);
    refreshEvent();
    return { ok: true, data: undefined };
  } catch (error) {
    return actionError(error, "updateGalleryTitleAction");
  }
}
