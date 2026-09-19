"use client";

import { KeyRoundIcon, ShuffleIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { setGalleryPinAction } from "@/app/(app)/events/[eventId]/gallery/actions";
import { CopyButton } from "@/components/copy-button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { newPinSchema, PIN_LENGTH } from "@/lib/validation/gallery";

/**
 * Sets the gallery PIN (random or chosen). The new PIN is shown once: only
 * its hash is stored, so it can be replaced but never read back.
 */
export function GalleryPinCard({
  eventId,
  hasPin,
}: {
  eventId: string;
  hasPin: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [newPin, setNewPin] = useState<string | null>(null);
  const [customPin, setCustomPin] = useState("");
  const [error, setError] = useState<string | null>(null);

  function save(pin?: string) {
    setError(null);
    setNewPin(null);
    if (pin !== undefined) {
      const parsed = newPinSchema.safeParse(pin);
      if (!parsed.success) {
        setError(parsed.error.issues[0]?.message ?? "Invalid PIN");
        return;
      }
    }
    startTransition(async () => {
      const result = await setGalleryPinAction(
        pin === undefined ? { eventId } : { eventId, pin },
      );
      if (!result.ok) {
        setError(result.error.fieldErrors?.pin?.[0] ?? result.error.message);
        return;
      }
      setNewPin(result.data.pin);
      setCustomPin("");
      router.refresh();
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Access PIN</CardTitle>
        <CardDescription>
          {hasPin
            ? "A PIN is set. For security it cannot be shown again; set a new one if you need to share it again."
            : `Customers need a ${PIN_LENGTH}-digit PIN to open the gallery.`}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {newPin && (
          <Alert>
            <KeyRoundIcon aria-hidden />
            <AlertTitle>New PIN</AlertTitle>
            <AlertDescription className="space-y-3">
              <p
                className="font-mono text-2xl font-semibold tracking-[0.3em] text-foreground"
                aria-label={`New PIN ${newPin.split("").join(" ")}`}
              >
                {newPin}
              </p>
              <p>
                Share it with your customer now. It will not be shown again.
              </p>
              <CopyButton value={newPin} label="Copy PIN" />
            </AlertDescription>
          </Alert>
        )}

        <Button
          type="button"
          variant={hasPin ? "outline" : "default"}
          disabled={pending}
          onClick={() => save()}
        >
          {pending ? <Spinner /> : <ShuffleIcon aria-hidden />}
          {hasPin ? "Generate a new PIN" : "Generate PIN"}
        </Button>

        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            save(customPin);
          }}
        >
          <Field data-invalid={!!error}>
            <FieldLabel htmlFor="custom-pin">Or choose your own</FieldLabel>
            <div className="flex gap-2">
              <Input
                id="custom-pin"
                inputMode="numeric"
                autoComplete="off"
                maxLength={PIN_LENGTH}
                placeholder="6 digits"
                value={customPin}
                aria-invalid={!!error}
                onChange={(event) =>
                  setCustomPin(
                    event.target.value.replace(/\D/g, "").slice(0, PIN_LENGTH),
                  )
                }
                className="max-w-36 font-mono tracking-widest"
              />
              <Button
                type="submit"
                variant="outline"
                disabled={pending || customPin.length !== PIN_LENGTH}
              >
                Save PIN
              </Button>
            </div>
            {error ? (
              <FieldError>{error}</FieldError>
            ) : (
              hasPin && (
                <FieldDescription>
                  Changing the PIN signs out customers who already opened the
                  gallery.
                </FieldDescription>
              )
            )}
          </Field>
        </form>
      </CardContent>
    </Card>
  );
}
