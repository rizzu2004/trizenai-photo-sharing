import { z } from "zod";
import { emailSchema, newPasswordSchema, personNameSchema } from "./auth";
import { idSchema } from "./common";

/** An admin creating a login for a team member. */
export const createTeamMemberSchema = z.object({
  name: personNameSchema,
  email: emailSchema,
  password: newPasswordSchema,
});

/** Assigning a team member to (or removing them from) an event. */
export const eventMemberSchema = z.object({
  eventId: idSchema,
  userId: idSchema,
});

export type CreateTeamMemberInput = z.input<typeof createTeamMemberSchema>;
export type EventMemberInput = z.input<typeof eventMemberSchema>;
