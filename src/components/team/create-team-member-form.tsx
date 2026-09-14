"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { createTeamMemberAction } from "@/app/(app)/team/actions";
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
import { applyFieldErrors } from "@/lib/form-errors";
import { PASSWORD_MIN_LENGTH } from "@/lib/validation/auth";
import {
  createTeamMemberSchema,
  type CreateTeamMemberInput,
} from "@/lib/validation/team";

const FIELDS = ["name", "email", "password"] as const;
const PASSWORD_ALPHABET =
  "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";

/** A random 16-character password from the browser's CSPRNG. */
function generatePassword(): string {
  const values = crypto.getRandomValues(new Uint32Array(16));
  return Array.from(
    values,
    (value) => PASSWORD_ALPHABET[value % PASSWORD_ALPHABET.length],
  ).join("");
}

export function CreateTeamMemberForm() {
  const router = useRouter();
  const [formError, setFormError] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const {
    register,
    handleSubmit,
    getValues,
    reset,
    setError,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<CreateTeamMemberInput>({
    resolver: zodResolver(createTeamMemberSchema),
    defaultValues: { name: "", email: "", password: "" },
  });

  const onSubmit = handleSubmit(async () => {
    setFormError(null);
    setCreated(null);
    const result = await createTeamMemberAction(getValues());
    if (!result.ok) {
      applyFieldErrors(setError, result.error.fieldErrors, FIELDS);
      setFormError(result.error.message);
      return;
    }
    setCreated(result.data.email);
    setShowPassword(false);
    reset();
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
        {created && (
          <Alert>
            <AlertDescription>
              Account created for <strong>{created}</strong>. Share the password
              with them securely; it isn&apos;t stored in a readable form and
              won&apos;t be shown again.
            </AlertDescription>
          </Alert>
        )}

        <Field data-invalid={!!errors.name}>
          <FieldLabel htmlFor="member-name">Name</FieldLabel>
          <Input
            id="member-name"
            autoComplete="off"
            aria-invalid={!!errors.name}
            {...register("name")}
          />
          <FieldError errors={[errors.name]} />
        </Field>

        <Field data-invalid={!!errors.email}>
          <FieldLabel htmlFor="member-email">Email</FieldLabel>
          <Input
            id="member-email"
            type="email"
            autoComplete="off"
            aria-invalid={!!errors.email}
            {...register("email")}
          />
          <FieldError errors={[errors.email]} />
        </Field>

        <Field data-invalid={!!errors.password}>
          <FieldLabel htmlFor="member-password">Initial password</FieldLabel>
          <div className="flex gap-2">
            <Input
              id="member-password"
              type={showPassword ? "text" : "password"}
              autoComplete="new-password"
              aria-invalid={!!errors.password}
              {...register("password")}
            />
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setValue("password", generatePassword(), {
                  shouldValidate: true,
                });
                setShowPassword(true);
              }}
            >
              Generate
            </Button>
          </div>
          <FieldDescription>
            At least {PASSWORD_MIN_LENGTH} characters. They sign in with this
            password.
          </FieldDescription>
          <FieldError errors={[errors.password]} />
        </Field>

        <Button type="submit" disabled={isSubmitting} className="w-fit">
          {isSubmitting && <Spinner />}
          Create team member
        </Button>
      </FieldGroup>
    </form>
  );
}
