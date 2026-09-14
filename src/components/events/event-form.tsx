"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { CheckIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import {
  createEventAction,
  updateEventAction,
} from "@/app/(app)/events/actions";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { applyFieldErrors } from "@/lib/form-errors";
import {
  EVENT_DESCRIPTION_MAX_LENGTH,
  eventFormSchema,
  type EventFormInput,
  type EventFormValues,
} from "@/lib/validation/event";

type EventFormProps =
  | { mode: "create" }
  | { mode: "edit"; eventId: string; defaultValues: EventFormInput };

const FIELDS = ["name", "eventDate", "description"] as const;

export function EventForm(props: EventFormProps) {
  const router = useRouter();
  const [formError, setFormError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const {
    register,
    handleSubmit,
    getValues,
    reset,
    setError,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<EventFormInput, unknown, EventFormValues>({
    resolver: zodResolver(eventFormSchema),
    defaultValues:
      props.mode === "edit"
        ? props.defaultValues
        : { name: "", eventDate: "", description: "" },
  });

  const onSubmit = handleSubmit(async () => {
    setFormError(null);
    setSaved(false);
    // Send the raw field values; the server validates them again.
    const input = getValues();

    if (props.mode === "create") {
      const result = await createEventAction(input);
      if (!result.ok) {
        applyFieldErrors(setError, result.error.fieldErrors, FIELDS);
        setFormError(result.error.message);
        return;
      }
      router.push(`/events/${result.data.id}`);
      return;
    }

    const result = await updateEventAction(props.eventId, input);
    if (!result.ok) {
      applyFieldErrors(setError, result.error.fieldErrors, FIELDS);
      setFormError(result.error.message);
      return;
    }
    reset(input);
    setSaved(true);
    router.refresh();
  });

  return (
    <form onSubmit={onSubmit} noValidate>
      <FieldGroup>
        {formError && (
          <Alert variant="destructive">
            <AlertDescription>{formError}</AlertDescription>
          </Alert>
        )}

        <Field data-invalid={!!errors.name}>
          <FieldLabel htmlFor="event-name">Event name</FieldLabel>
          <Input
            id="event-name"
            placeholder="Arjun & Priya Wedding"
            aria-invalid={!!errors.name}
            {...register("name")}
          />
          <FieldError errors={[errors.name]} />
        </Field>

        <Field data-invalid={!!errors.eventDate}>
          <FieldLabel htmlFor="event-date">Date</FieldLabel>
          <Input
            id="event-date"
            type="date"
            className="w-fit"
            aria-invalid={!!errors.eventDate}
            {...register("eventDate")}
          />
          <FieldDescription>Optional.</FieldDescription>
          <FieldError errors={[errors.eventDate]} />
        </Field>

        <Field data-invalid={!!errors.description}>
          <FieldLabel htmlFor="event-description">Description</FieldLabel>
          <Textarea
            id="event-description"
            rows={4}
            maxLength={EVENT_DESCRIPTION_MAX_LENGTH}
            placeholder="Venue, schedule or notes for your team"
            aria-invalid={!!errors.description}
            {...register("description")}
          />
          <FieldError errors={[errors.description]} />
        </Field>

        <div className="flex items-center gap-3">
          <Button
            type="submit"
            disabled={isSubmitting || (props.mode === "edit" && !isDirty)}
          >
            {isSubmitting && <Spinner />}
            {props.mode === "create" ? "Create event" : "Save changes"}
          </Button>
          {saved && !isDirty && (
            <span
              className="flex items-center gap-1 text-sm text-muted-foreground"
              role="status"
            >
              <CheckIcon className="size-4" aria-hidden />
              Saved
            </span>
          )}
        </div>
      </FieldGroup>
    </form>
  );
}
