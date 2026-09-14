import { z } from "zod";

/** Record identifiers (cuid2 or Better Auth ids): short, URL-safe strings. */
export const idSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,64}$/, "Invalid identifier");

export function isValidId(value: unknown): value is string {
  return idSchema.safeParse(value).success;
}
