"use client";

import { LockKeyholeIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { unlockGalleryAction } from "@/app/gallery/[slug]/actions";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { PIN_LENGTH } from "@/lib/validation/gallery";

export function PinForm({ slug }: { slug: string }) {
  const router = useRouter();
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pin.length !== PIN_LENGTH) {
      setError(`Enter the ${PIN_LENGTH}-digit PIN.`);
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await unlockGalleryAction({ slug, pin });
      if (!result.ok) {
        setPin("");
        setError(result.error.message);
        // The gallery was unpublished meanwhile: show the "not available" page.
        if (result.error.code === "NOT_FOUND") router.refresh();
        return;
      }
      // The action set the access cookie; render the gallery.
      router.refresh();
    });
  }

  return (
    <Card className="w-full max-w-sm">
      <CardHeader className="text-center">
        <div className="mx-auto mb-2 flex size-10 items-center justify-center rounded-full bg-muted">
          <LockKeyholeIcon className="size-5" aria-hidden />
        </div>
        <CardTitle>This gallery is private</CardTitle>
        <CardDescription>
          Enter the {PIN_LENGTH}-digit PIN you received with the link.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} noValidate className="space-y-4">
          <Field data-invalid={!!error}>
            <FieldLabel htmlFor="gallery-pin" className="sr-only">
              PIN
            </FieldLabel>
            <Input
              id="gallery-pin"
              name="pin"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]*"
              maxLength={PIN_LENGTH}
              autoFocus
              value={pin}
              aria-invalid={!!error}
              aria-describedby={error ? "gallery-pin-error" : undefined}
              onChange={(event) =>
                setPin(
                  event.target.value.replace(/\D/g, "").slice(0, PIN_LENGTH),
                )
              }
              className="h-12 text-center font-mono text-2xl tracking-[0.5em]"
            />
            {error && <FieldError id="gallery-pin-error">{error}</FieldError>}
          </Field>
          <Button
            type="submit"
            className="w-full"
            size="lg"
            disabled={pending || pin.length !== PIN_LENGTH}
          >
            {pending && <Spinner />}
            View gallery
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
