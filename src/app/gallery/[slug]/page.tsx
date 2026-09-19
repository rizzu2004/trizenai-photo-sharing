import { CalendarIcon, ImagesIcon } from "lucide-react";
import { cookies } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CustomerGalleryGrid } from "@/components/gallery/customer-gallery-grid";
import { LockGalleryButton } from "@/components/gallery/lock-gallery-button";
import { PinForm } from "@/components/gallery/pin-form";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { formatEventDate } from "@/lib/format";
import { GALLERY_ACCESS_COOKIE } from "@/server/gallery-access/cookie";
import {
  GALLERY_PAGE_SIZE,
  viewCustomerGallery,
} from "@/server/services/customer-gallery";

/**
 * The customer's view of a gallery. Every request re-checks that the gallery
 * is published and that the access cookie is valid for its current PIN; the
 * service decides what (if anything) may be shown.
 */
export default async function CustomerGalleryPage({
  params,
  searchParams,
}: PageProps<"/gallery/[slug]">) {
  const { slug } = await params;
  const { cursor } = await searchParams;
  const token = (await cookies()).get(GALLERY_ACCESS_COOKIE)?.value;

  const view = await viewCustomerGallery({
    slug,
    token,
    cursor: typeof cursor === "string" ? cursor : null,
  });

  if (view.status === "NOT_FOUND") notFound();
  if (view.status === "PIN_REQUIRED") {
    return (
      <div className="flex flex-1 items-center justify-center">
        <PinForm slug={slug} />
      </div>
    );
  }

  const { gallery, photos, nextCursor } = view;
  const firstPage = typeof cursor !== "string";

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-balance">
            {gallery.title}
          </h1>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
            {gallery.eventDate && (
              <span className="inline-flex items-center gap-1.5">
                <CalendarIcon className="size-3.5" aria-hidden />
                {formatEventDate(gallery.eventDate)}
              </span>
            )}
            <span>
              {gallery.photoCount.toLocaleString("en-IN")}{" "}
              {gallery.photoCount === 1 ? "photo" : "photos"}
            </span>
          </p>
        </div>
        <LockGalleryButton slug={slug} />
      </div>

      {photos.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ImagesIcon />
            </EmptyMedia>
            <EmptyTitle>No photos here yet</EmptyTitle>
            <EmptyDescription>
              Check back later: the photographer is still preparing this
              gallery.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <CustomerGalleryGrid photos={photos} />
      )}

      {(!firstPage || nextCursor) && (
        <nav className="flex justify-between gap-2" aria-label="Pagination">
          {!firstPage ? (
            <Button asChild variant="ghost">
              <Link href={`/gallery/${slug}`}>Back to the start</Link>
            </Button>
          ) : (
            <span />
          )}
          {nextCursor && (
            <Button asChild variant="outline">
              <Link href={`/gallery/${slug}?cursor=${nextCursor}`}>
                Next {GALLERY_PAGE_SIZE} photos
              </Link>
            </Button>
          )}
        </nav>
      )}
    </div>
  );
}
