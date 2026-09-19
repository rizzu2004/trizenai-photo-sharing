import { CheckCircle2Icon, CircleIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { GalleryPinCard } from "@/components/gallery/gallery-pin-card";
import { GalleryTitleForm } from "@/components/gallery/gallery-title-form";
import { PublishControls } from "@/components/gallery/publish-controls";
import { ShareLink } from "@/components/gallery/share-link";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { env } from "@/env";
import { formatEventDate } from "@/lib/format";
import { orNotFound } from "@/server/auth/session";
import {
  getGalleryOverview,
  type GalleryState,
} from "@/server/services/gallery";
import { loadEvent } from "../data";

export const metadata: Metadata = { title: "Gallery" };

const STATE_LABELS: Record<GalleryState, string> = {
  NOT_STARTED: "Not started",
  DRAFT: "Draft",
  PUBLISHED: "Published",
};

export default async function EventGalleryPage({
  params,
}: PageProps<"/events/[eventId]/gallery">) {
  const { eventId } = await params;
  const { user, event } = await loadEvent(eventId);
  if (event.access !== "OWNER") notFound();

  const gallery = await orNotFound(getGalleryOverview(user, eventId));
  const published = gallery.state === "PUBLISHED";
  const shareUrl = gallery.slug
    ? `${env.BETTER_AUTH_URL}/gallery/${gallery.slug}`
    : null;
  const count = (n: number) => n.toLocaleString("en-IN");

  const steps = [
    {
      done: gallery.selectedPhotoCount > 0,
      label: `${count(gallery.selectedPhotoCount)} of ${count(gallery.uploadedPhotoCount)} uploaded photos selected`,
      action: (
        <Link
          href={`/events/${eventId}/photos`}
          className="text-sm font-medium underline-offset-4 hover:underline"
        >
          {gallery.selectedPhotoCount > 0
            ? "Review selection"
            : "Select photos"}
        </Link>
      ),
    },
    {
      done: gallery.hasPin,
      label: gallery.hasPin ? "PIN set" : "No PIN yet",
      action: null,
    },
    {
      done: published,
      label:
        published && gallery.publishedAt
          ? `Published on ${formatEventDate(gallery.publishedAt)}`
          : "Not published",
      action: null,
    },
  ];

  return (
    <section className="space-y-6">
      <PageHeader
        as="h2"
        title="Customer gallery"
        description="Share the photos you select through a private link and PIN. Customers don't need an account."
      />

      <div className="grid gap-6 lg:grid-cols-5">
        <div className="space-y-6 lg:col-span-3">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                Status
                <Badge variant={published ? "default" : "secondary"}>
                  {STATE_LABELS[gallery.state]}
                </Badge>
              </CardTitle>
              <CardDescription>
                {published
                  ? "Customers with the link and PIN can view the selected photos."
                  : "Select photos and set a PIN, then publish."}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="space-y-3">
                {steps.map((step) => (
                  <li
                    key={step.label}
                    className="flex flex-wrap items-center gap-x-3 gap-y-1"
                  >
                    {step.done ? (
                      <CheckCircle2Icon
                        className="size-4 text-primary"
                        aria-label="Done"
                      />
                    ) : (
                      <CircleIcon
                        className="size-4 text-muted-foreground"
                        aria-label="To do"
                      />
                    )}
                    <span className="text-sm">{step.label}</span>
                    {step.action}
                  </li>
                ))}
              </ul>
            </CardContent>
            <CardFooter>
              <PublishControls
                eventId={eventId}
                published={published}
                canPublish={gallery.hasPin && gallery.selectedPhotoCount > 0}
              />
            </CardFooter>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Share link</CardTitle>
              <CardDescription>
                The link only works while the gallery is published, and
                customers also need the PIN. Send the PIN separately from the
                link if you can.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {shareUrl ? (
                <ShareLink url={shareUrl} />
              ) : (
                <p className="text-sm text-muted-foreground">
                  The link is created when you select photos or set a PIN.
                </p>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6 lg:col-span-2">
          <GalleryPinCard eventId={eventId} hasPin={gallery.hasPin} />
          <Card>
            <CardHeader>
              <CardTitle>Details</CardTitle>
            </CardHeader>
            <CardContent>
              <GalleryTitleForm eventId={eventId} title={gallery.title} />
            </CardContent>
          </Card>
        </div>
      </div>
    </section>
  );
}
