import "server-only";
import { cache } from "react";
import { orNotFound, requireUser } from "@/server/auth/session";
import { getEventDetail } from "@/server/services/events";

/**
 * The signed-in user and the event, loaded once per request and shared by
 * the event layout and its pages. Inaccessible events render the 404 page.
 */
export const loadEvent = cache(async (eventId: string) => {
  const user = await requireUser();
  const event = await orNotFound(getEventDetail(user, eventId));
  return { user, event };
});
