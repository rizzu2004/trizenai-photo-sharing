import type { FieldValues, Path, UseFormSetError } from "react-hook-form";

/** Shows server-side field errors (from an ActionResult) next to their inputs. */
export function applyFieldErrors<T extends FieldValues>(
  setError: UseFormSetError<T>,
  fieldErrors: Record<string, string[]> | undefined,
  fields: readonly Path<T>[],
): void {
  if (!fieldErrors) return;
  for (const field of fields) {
    const message = fieldErrors[field]?.[0];
    if (message) setError(field, { type: "server", message });
  }
}
