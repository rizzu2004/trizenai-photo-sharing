"use client";

import { CheckIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { updateGalleryTitleAction } from "@/app/(app)/events/[eventId]/gallery/actions";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import {
  GALLERY_TITLE_MAX_LENGTH,
  galleryTitleSchema,
} from "@/lib/validation/gallery";

export function GalleryTitleForm({
  eventId,
  title,
}: {
  eventId: string;
  title: string;
}) {
  const router = useRouter();
  const [value, setValue] = useState(title);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, startTransition] = useTransition();

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        setSaved(false);
        const parsed = galleryTitleSchema.safeParse({ eventId, title: value });
        if (!parsed.success) {
          setError(parsed.error.issues[0]?.message ?? "Invalid title");
          return;
        }
        setError(null);
        startTransition(async () => {
          const result = await updateGalleryTitleAction({
            eventId,
            title: value,
          });
          if (!result.ok) {
            setError(
              result.error.fieldErrors?.title?.[0] ?? result.error.message,
            );
            return;
          }
          setSaved(true);
          router.refresh();
        });
      }}
    >
      <Field data-invalid={!!error}>
        <FieldLabel htmlFor="gallery-title">
          Title shown to customers
        </FieldLabel>
        <div className="flex gap-2">
          <Input
            id="gallery-title"
            value={value}
            maxLength={GALLERY_TITLE_MAX_LENGTH}
            aria-invalid={!!error}
            onChange={(event) => {
              setValue(event.target.value);
              setSaved(false);
            }}
          />
          <Button
            type="submit"
            variant="outline"
            disabled={pending || value.trim() === title}
          >
            {pending && <Spinner />}
            Save
          </Button>
        </div>
        {error && <FieldError>{error}</FieldError>}
        {saved && !error && (
          <p
            role="status"
            className="flex items-center gap-1 text-sm text-muted-foreground"
          >
            <CheckIcon className="size-4" aria-hidden />
            Saved
          </p>
        )}
      </Field>
    </form>
  );
}
