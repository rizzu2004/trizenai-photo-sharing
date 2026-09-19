import { ImagesIcon, UploadIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { PhotoGrid } from "@/components/photos/photo-grid";
import { SelectionToolbar } from "@/components/photos/selection-toolbar";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { cn } from "@/lib/utils";
import { orNotFound } from "@/server/auth/session";
import { getGalleryOverview } from "@/server/services/gallery";
import {
  listEventPhotos,
  PHOTOS_PAGE_SIZE,
  type PhotoFilter,
} from "@/server/services/photos";
import { loadEvent } from "../data";

export const metadata: Metadata = { title: "Photos" };

export default async function EventPhotosPage({
  params,
  searchParams,
}: PageProps<"/events/[eventId]/photos">) {
  const { eventId } = await params;
  const { cursor, show } = await searchParams;
  const { user, event } = await loadEvent(eventId);
  const isOwner = event.access === "OWNER";
  const filter: PhotoFilter =
    isOwner && show === "selected" ? "selected" : "all";

  const [page, gallery] = await Promise.all([
    orNotFound(
      listEventPhotos(user, eventId, {
        cursor: typeof cursor === "string" ? cursor : null,
        filter,
      }),
    ),
    isOwner ? orNotFound(getGalleryOverview(user, eventId)) : null,
  ]);

  const base = `/events/${eventId}/photos`;
  const withFilter = (extra: string) => {
    const query = [filter === "selected" ? "show=selected" : "", extra]
      .filter(Boolean)
      .join("&");
    return query ? `${base}?${query}` : base;
  };
  const uploadHref = `/events/${eventId}/upload`;
  const count = (n: number) => n.toLocaleString("en-IN");

  return (
    <section className="space-y-4">
      <PageHeader
        as="h2"
        title={isOwner ? "All photos" : "My uploads"}
        description={
          gallery
            ? `Total uploaded: ${count(gallery.uploadedPhotoCount)} | Selected for the gallery: ${count(gallery.selectedPhotoCount)}`
            : "Only the photos you uploaded to this event are shown here."
        }
        actions={
          <>
            {isOwner && (
              <Button asChild variant="outline">
                <Link href={`/events/${eventId}/gallery`}>
                  Gallery settings
                </Link>
              </Button>
            )}
            <Button asChild>
              <Link href={uploadHref}>
                <UploadIcon aria-hidden />
                Upload photos
              </Link>
            </Button>
          </>
        }
      />

      {gallery && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <nav aria-label="Filter photos" className="flex gap-1">
            {(
              [
                ["all", base, `All (${count(gallery.uploadedPhotoCount)})`],
                [
                  "selected",
                  `${base}?show=selected`,
                  `Selected (${count(gallery.selectedPhotoCount)})`,
                ],
              ] as const
            ).map(([value, href, label]) => (
              <Button
                key={value}
                asChild
                size="sm"
                variant={filter === value ? "secondary" : "ghost"}
              >
                <Link
                  href={href}
                  aria-current={filter === value ? "page" : undefined}
                  className={cn(filter === value && "font-semibold")}
                >
                  {label}
                </Link>
              </Button>
            ))}
          </nav>
          <SelectionToolbar
            eventId={eventId}
            uploadedCount={gallery.uploadedPhotoCount}
            selectedCount={gallery.selectedPhotoCount}
          />
        </div>
      )}

      {page.photos.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ImagesIcon />
            </EmptyMedia>
            <EmptyTitle>
              {filter === "selected" ? "No photos selected" : "No photos yet"}
            </EmptyTitle>
            <EmptyDescription>
              {filter === "selected"
                ? "Select photos under All to add them to the gallery."
                : isOwner
                  ? "Photos uploaded by you or your team will appear here."
                  : "Photos you upload to this event will appear here."}
            </EmptyDescription>
          </EmptyHeader>
          {filter === "all" && (
            <EmptyContent>
              <Button asChild variant="outline">
                <Link href={uploadHref}>Upload photos</Link>
              </Button>
            </EmptyContent>
          )}
        </Empty>
      ) : (
        <PhotoGrid
          photos={page.photos}
          showUploader={isOwner}
          selectionEventId={isOwner ? eventId : undefined}
        />
      )}

      {(cursor || page.nextCursor) && (
        <nav className="flex justify-between gap-2" aria-label="Pagination">
          {cursor ? (
            <Button asChild variant="ghost">
              <Link href={withFilter("")}>Back to newest</Link>
            </Button>
          ) : (
            <span />
          )}
          {page.nextCursor && (
            <Button asChild variant="outline">
              <Link href={withFilter(`cursor=${page.nextCursor}`)}>
                Next {PHOTOS_PAGE_SIZE} photos
              </Link>
            </Button>
          )}
        </nav>
      )}
    </section>
  );
}
