import "server-only";
import type { z } from "zod";
import { validationErrorFromZod } from "./errors";

/**
 * Parses untrusted input at the service boundary. Every service validates
 * its own input, so an unvalidated Server Action or Route Handler cannot
 * become a hole.
 */
export function parseInput<Schema extends z.ZodType>(
  schema: Schema,
  input: unknown,
): z.output<Schema> {
  const result = schema.safeParse(input);
  if (!result.success) throw validationErrorFromZod(result.error);
  return result.data;
}
