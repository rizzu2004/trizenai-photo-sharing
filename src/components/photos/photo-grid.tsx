"use client";

import { Trash2Icon } from "lucide-react";
import { deletePhotoAction } from "@/app/(app)/events/[eventId]/actions";
import { ConfirmActionButton } from "@/components/confirm-action-button";
import { formatEventDate } from "@/lib/format";
import { formatBytes } from "@/lib/validation/upload";

export type PhotoGridItem = {
  id: string;
  filename: string;
  sizeBytes: number;
  uploadedAt: Date | null;
  uploaderName: string;
  viewUrl: string;
  canDelete: boolean;
};

export function PhotoGrid({
  photos,
  showUploader,
}: {
  photos: PhotoGridItem[];
  showUploader: boolean;
}) {
  return (
    <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
      {photos.map((photo) => (
        <li
          key={photo.id}
          className="flex flex-col overflow-hidden rounded-xl border bg-card"
        >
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
                  description={`"${photo.filename}" will be permanently removed from the event and from storage.`}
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
