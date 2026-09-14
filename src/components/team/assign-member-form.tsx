"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { assignMemberAction } from "@/app/(app)/events/[eventId]/actions";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";

type Candidate = { id: string; name: string; email: string };

export function AssignMemberForm({
  eventId,
  candidates,
}: {
  eventId: string;
  candidates: Candidate[];
}) {
  const router = useRouter();
  const [userId, setUserId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (candidates.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        Everyone in your team is already assigned.{" "}
        <Link
          href="/team"
          className="font-medium text-foreground underline-offset-4 hover:underline"
        >
          Create a team member
        </Link>{" "}
        to add someone new.
      </p>
    );
  }

  function assign() {
    if (!userId) return;
    setError(null);
    startTransition(async () => {
      const result = await assignMemberAction({ eventId, userId });
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      setUserId("");
      router.refresh();
    });
  }

  return (
    <div className="space-y-3">
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <Field>
        <FieldLabel htmlFor="assign-member">Team member</FieldLabel>
        <div className="flex flex-col gap-2 sm:flex-row">
          <select
            id="assign-member"
            value={userId}
            onChange={(event) => setUserId(event.target.value)}
            className="h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 sm:max-w-sm"
          >
            <option value="">Choose a team member…</option>
            {candidates.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                {candidate.name} ({candidate.email})
              </option>
            ))}
          </select>
          <Button type="button" onClick={assign} disabled={!userId || pending}>
            {pending && <Spinner />}
            Assign to event
          </Button>
        </div>
      </Field>
    </div>
  );
}
