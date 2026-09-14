import { ImagesIcon, UploadIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { PhotoGrid } from "@/components/photos/photo-grid";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { orNotFound } from "@/server/auth/session";
import { listEventPhotos, PHOTOS_PAGE_SIZE } from "@/server/services/photos";
import { loadEvent } from "../data";

export const metadata: Metadata = { title: "Photos" };

export default async function EventPhotosPage({
  params,
  searchParams,
}: PageProps<"/events/[eventId]/photos">) {
  const { eventId } = await params;
  const { cursor } = await searchParams;
  const { user, event } = await loadEvent(eventId);
  const page = await orNotFound(
    listEventPhotos(user, eventId, {
      cursor: typeof cursor === "string" ? cursor : null,
    }),
  );
  const isOwner = page.scope === "ALL";
  const uploadHref = `/events/${eventId}/upload`;

  return (
    <section className="space-y-4">
      <PageHeader
        as="h2"
        title={isOwner ? "All photos" : "My uploads"}
        description={
          isOwner
            ? `${event.visiblePhotoCount.toLocaleString("en-IN")} photos uploaded by you and your team.`
            : "Only the photos you uploaded to this event are shown here."
        }
        actions={
          <Button asChild>
            <Link href={uploadHref}>
              <UploadIcon aria-hidden />
              Upload photos
            </Link>
          </Button>
        }
      />

      {page.photos.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ImagesIcon />
            </EmptyMedia>
            <EmptyTitle>No photos yet</EmptyTitle>
            <EmptyDescription>
              {isOwner
                ? "Photos uploaded by you or your team will appear here."
                : "Photos you upload to this event will appear here."}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button asChild variant="outline">
              <Link href={uploadHref}>Upload photos</Link>
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <PhotoGrid photos={page.photos} showUploader={isOwner} />
      )}

      {(cursor || page.nextCursor) && (
        <nav className="flex justify-between gap-2" aria-label="Pagination">
          {cursor ? (
            <Button asChild variant="ghost">
              <Link href={`/events/${eventId}/photos`}>Back to newest</Link>
            </Button>
          ) : (
            <span />
          )}
          {page.nextCursor && (
            <Button asChild variant="outline">
              <Link
                href={`/events/${eventId}/photos?cursor=${page.nextCursor}`}
              >
                Next {PHOTOS_PAGE_SIZE} photos
              </Link>
            </Button>
          )}
        </nav>
      )}
    </section>
  );
}
