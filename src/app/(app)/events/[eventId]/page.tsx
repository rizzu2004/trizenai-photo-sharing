import { ImageIcon, UploadIcon, UsersIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { EventForm } from "@/components/events/event-form";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { toDateInputValue } from "@/lib/validation/event";
import { loadEvent } from "./data";

export async function generateMetadata({
  params,
}: PageProps<"/events/[eventId]">): Promise<Metadata> {
  const { eventId } = await params;
  const { event } = await loadEvent(eventId);
  return { title: event.name };
}

export default async function EventOverviewPage({
  params,
}: PageProps<"/events/[eventId]">) {
  const { eventId } = await params;
  const { event } = await loadEvent(eventId);
  const isOwner = event.access === "OWNER";
  const base = `/events/${event.id}`;

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-1">
          <Stat
            icon={<ImageIcon aria-hidden />}
            label={isOwner ? "Uploaded photos" : "Your uploads"}
            value={event.visiblePhotoCount}
          />
          {isOwner && (
            <Stat
              icon={<UsersIcon aria-hidden />}
              label="Team members"
              value={event.memberCount ?? 0}
            />
          )}
        </div>
        <Card>
          <CardHeader>
            <CardTitle>Next steps</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            <Button asChild>
              <Link href={`${base}/upload`}>
                <UploadIcon aria-hidden />
                Upload photos
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href={`${base}/photos`}>
                {isOwner ? "Review all photos" : "View my uploads"}
              </Link>
            </Button>
            {isOwner && (
              <>
                <Button asChild variant="outline">
                  <Link href={`${base}/gallery`}>Customer gallery</Link>
                </Button>
                <Button asChild variant="outline">
                  <Link href={`${base}/team`}>Manage team</Link>
                </Button>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      <Card className="lg:col-span-2">
        <CardHeader>
          <CardTitle>Event details</CardTitle>
          {!isOwner && (
            <CardDescription>
              Only the event&apos;s admin can edit these.
            </CardDescription>
          )}
        </CardHeader>
        <CardContent>
          {isOwner ? (
            <EventForm
              mode="edit"
              eventId={event.id}
              defaultValues={{
                name: event.name,
                eventDate: toDateInputValue(event.eventDate),
                description: event.description ?? "",
              }}
            />
          ) : (
            <p className="text-sm whitespace-pre-line text-muted-foreground">
              {event.description ?? "No description."}
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function Stat({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: number;
}) {
  return (
    <div className="rounded-xl border p-4">
      <div className="flex items-center gap-2 text-sm text-muted-foreground [&_svg]:size-4">
        {icon}
        {label}
      </div>
      <p className="mt-1 text-2xl font-semibold tabular-nums">
        {value.toLocaleString("en-IN")}
      </p>
    </div>
  );
}
