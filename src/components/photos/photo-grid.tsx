"use client";

import { Trash2Icon } from "lucide-react";
import { useOptimistic, useState, useTransition } from "react";
import { deletePhotoAction } from "@/app/(app)/events/[eventId]/actions";
import { setPhotoSelectionAction } from "@/app/(app)/events/[eventId]/gallery/actions";
import { ConfirmActionButton } from "@/components/confirm-action-button";
import { Badge } from "@/components/ui/badge";
import { formatEventDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { formatBytes } from "@/lib/validation/upload";

export type PhotoGridItem = {
  id: string;
  filename: string;
  sizeBytes: number;
  uploadedAt: Date | null;
  uploaderName: string;
  viewUrl: string;
  selected: boolean;
  canDelete: boolean;
};

export function PhotoGrid({
  photos,
  showUploader,
  selectionEventId,
}: {
  photos: PhotoGridItem[];
  showUploader: boolean;
  /** When set, the viewer (the event's admin) can select photos for the gallery. */
  selectionEventId?: string;
}) {
  return (
    <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
      {photos.map((photo) => (
        <li
          key={photo.id}
          className={cn(
            "flex flex-col overflow-hidden rounded-xl border bg-card",
            selectionEventId && photo.selected && "ring-2 ring-primary",
          )}
        >
          <div className="relative">
            <a
              href={photo.viewUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="block aspect-square bg-muted"
              aria-label={`Open ${photo.filename} in a new tab`}
            >
              {/* Presigned, short-lived URLs from private storage: next/image
                  optimisation would cache per signature, so a plain lazy img is used. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={photo.viewUrl}
                alt={photo.filename}
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
                className="size-full object-cover"
              />
            </a>
            {selectionEventId ? (
              <SelectionToggle
                eventId={selectionEventId}
                photoId={photo.id}
                filename={photo.filename}
                selected={photo.selected}
              />
            ) : (
              photo.selected && (
                <Badge className="absolute top-2 left-2">In gallery</Badge>
              )
            )}
          </div>
          <div className="flex flex-1 flex-col gap-2 p-3 text-sm">
            <div className="min-w-0">
              <p className="truncate font-medium" title={photo.filename}>
                {photo.filename}
              </p>
              <p className="truncate text-xs text-muted-foreground">
                {formatBytes(photo.sizeBytes)}
                {photo.uploadedAt && ` · ${formatEventDate(photo.uploadedAt)}`}
                {showUploader && ` · ${photo.uploaderName}`}
              </p>
            </div>
            {photo.canDelete && (
              <div className="mt-auto">
                <ConfirmActionButton
                  size="sm"
                  label={
                    <>
                      <Trash2Icon aria-hidden />
                      Delete
                    </>
                  }
                  title="Delete this photo?"
                  description={`"${photo.filename}" will be permanently removed from the event, from any gallery and from storage.`}
                  confirmLabel="Delete photo"
                  action={() => deletePhotoAction(photo.id)}
                />
              </div>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Adds a photo to, or removes it from, the gallery, updating instantly. */
function SelectionToggle({
  eventId,
  photoId,
  filename,
  selected,
}: {
  eventId: string;
  photoId: string;
  filename: string;
  selected: boolean;
}) {
  const [optimisticSelected, setOptimisticSelected] = useOptimistic(selected);
  const [failed, setFailed] = useState(false);
  const [, startTransition] = useTransition();

  function toggle() {
    const next = !optimisticSelected;
    setFailed(false);
    startTransition(async () => {
      setOptimisticSelected(next);
      // The action revalidates the event pages, so fresh props arrive with its response.
      const result = await setPhotoSelectionAction({
        eventId,
        photoIds: [photoId],
        selected: next,
      });
      if (!result.ok) setFailed(true);
    });
  }

  return (
    <label
      className={cn(
        "absolute top-2 left-2 flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium shadow-sm",
        optimisticSelected
          ? "border-primary bg-primary text-primary-foreground"
          : "bg-background/90 text-foreground",
        failed && "border-destructive",
      )}
    >
      <input
        type="checkbox"
        checked={optimisticSelected}
        onChange={toggle}
        className="size-3.5 accent-current"
      />
      {failed ? "Try again" : optimisticSelected ? "Selected" : "Select"}
      <span className="sr-only"> {filename} for the gallery</span>
    </label>
  );
}
