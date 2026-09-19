"use client";

import { EyeOffIcon, GlobeIcon } from "lucide-react";
import {
  publishGalleryAction,
  unpublishGalleryAction,
} from "@/app/(app)/events/[eventId]/gallery/actions";
import { ConfirmActionButton } from "@/components/confirm-action-button";

export function PublishControls({
  eventId,
  published,
  canPublish,
}: {
  eventId: string;
  published: boolean;
  canPublish: boolean;
}) {
  if (published) {
    return (
      <ConfirmActionButton
        size="default"
        variant="outline"
        label={
          <>
            <EyeOffIcon aria-hidden />
            Unpublish
          </>
        }
        title="Unpublish this gallery?"
        description="Customers lose access immediately, even if they already entered the PIN. You can publish it again later."
        confirmLabel="Unpublish"
        action={() => unpublishGalleryAction({ eventId })}
      />
    );
  }
  return (
    <ConfirmActionButton
      size="default"
      variant="default"
      disabled={!canPublish}
      label={
        <>
          <GlobeIcon aria-hidden />
          Publish gallery
        </>
      }
      title="Publish this gallery?"
      description="Anyone with the link and the PIN will be able to view the selected photos. Photos you select or remove later are updated for them immediately."
      confirmLabel="Publish"
      action={() => publishGalleryAction({ eventId })}
    />
  );
}
