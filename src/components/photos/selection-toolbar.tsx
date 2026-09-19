"use client";

import { CheckCheckIcon, XIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  clearSelectionAction,
  selectAllPhotosAction,
} from "@/app/(app)/events/[eventId]/gallery/actions";
import { ConfirmActionButton } from "@/components/confirm-action-button";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

export function SelectionToolbar({
  eventId,
  uploadedCount,
  selectedCount,
}: {
  eventId: string;
  uploadedCount: number;
  selectedCount: number;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <div className="flex flex-wrap items-start gap-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={pending || selectedCount >= uploadedCount}
        onClick={() => {
          setError(null);
          startTransition(async () => {
            const result = await selectAllPhotosAction({ eventId });
            if (!result.ok) setError(result.error.message);
            else router.refresh();
          });
        }}
      >
        {pending ? <Spinner /> : <CheckCheckIcon aria-hidden />}
        Select all {uploadedCount.toLocaleString("en-IN")}
      </Button>
      <ConfirmActionButton
        variant="outline"
        disabled={selectedCount === 0}
        label={
          <>
            <XIcon aria-hidden />
            Clear selection
          </>
        }
        title="Clear the selection?"
        description="All photos are removed from the gallery. If it is published, customers will see an empty gallery until you select photos again."
        confirmLabel="Clear selection"
        action={() => clearSelectionAction({ eventId })}
      />
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
