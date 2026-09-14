import { z } from "zod";

export const EVENT_NAME_MAX_LENGTH = 120;
export const EVENT_DESCRIPTION_MAX_LENGTH = 2000;

/** A real calendar date in YYYY-MM-DD form within a sensible range. */
function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return false;
  const year = date.getUTCFullYear();
  return date.toISOString().startsWith(value) && year >= 2000 && year <= 2100;
}

/**
 * Event form fields as the browser sends them (all strings). The output is
 * what the service stores: an optional date at UTC midnight and a
 * description that is null when blank.
 */
export const eventFormSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Enter an event name of at least 2 characters")
    .max(
      EVENT_NAME_MAX_LENGTH,
      `Use at most ${EVENT_NAME_MAX_LENGTH} characters`,
    ),
  eventDate: z
    .string()
    .trim()
    .refine(
      (value) => value === "" || isCalendarDate(value),
      "Enter a valid date",
    )
    .transform((value) =>
      value === "" ? null : new Date(`${value}T00:00:00.000Z`),
    ),
  description: z
    .string()
    .trim()
    .max(
      EVENT_DESCRIPTION_MAX_LENGTH,
      `Use at most ${EVENT_DESCRIPTION_MAX_LENGTH} characters`,
    )
    .transform((value) => (value === "" ? null : value)),
});

export type EventFormInput = z.input<typeof eventFormSchema>;
export type EventFormValues = z.output<typeof eventFormSchema>;

/** YYYY-MM-DD for a stored event date (for pre-filling the edit form). */
export function toDateInputValue(date: Date | null): string {
  return date ? date.toISOString().slice(0, 10) : "";
}
