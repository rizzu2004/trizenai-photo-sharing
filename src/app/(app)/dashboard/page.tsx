import {
  CalendarDaysIcon,
  CalendarIcon,
  ImageIcon,
  PlusIcon,
  UsersIcon,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Role } from "@/generated/prisma/enums";
import { formatEventDate } from "@/lib/format";
import { requireUser } from "@/server/auth/session";
import {
  listAccessibleEvents,
  type EventSummary,
} from "@/server/services/events";

export const metadata: Metadata = { title: "Dashboard" };

export default async function DashboardPage() {
  const user = await requireUser();
  const events = await listAccessibleEvents(user);
  const isAdmin = user.role === Role.ADMIN;

  const createButton = isAdmin && (
    <Button asChild>
      <Link href="/events/new">
        <PlusIcon aria-hidden />
        Create event
      </Link>
    </Button>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title={isAdmin ? "Your events" : "Assigned events"}
        description={
          isAdmin
            ? "Events you manage, with their uploads and team."
            : "Events your admin has assigned you to. You can upload photos to these."
        }
        actions={events.length > 0 ? createButton : undefined}
      />

      {events.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CalendarDaysIcon />
            </EmptyMedia>
            <EmptyTitle>
              {isAdmin ? "No events yet" : "No assigned events"}
            </EmptyTitle>
            <EmptyDescription>
              {isAdmin
                ? "Create your first event, then add your team so they can upload photos."
                : "When your admin assigns you to an event, it will appear here."}
            </EmptyDescription>
          </EmptyHeader>
          {createButton && <EmptyContent>{createButton}</EmptyContent>}
        </Empty>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {events.map((event) => (
            <li key={event.id}>
              <EventCard event={event} isAdmin={isAdmin} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function EventCard({
  event,
  isAdmin,
}: {
  event: EventSummary;
  isAdmin: boolean;
}) {
  return (
    <Link
      href={`/events/${event.id}`}
      className="block h-full rounded-xl focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
    >
      <Card className="h-full transition-colors hover:bg-muted/40">
        <CardHeader>
          <CardTitle className="truncate">{event.name}</CardTitle>
          <CardDescription className="flex items-center gap-1.5">
            <CalendarIcon className="size-3.5" aria-hidden />
            {event.eventDate ? formatEventDate(event.eventDate) : "No date set"}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <ImageIcon className="size-3.5" aria-hidden />
            {event.photoCount} {isAdmin ? "photos" : "of your photos"}
          </span>
          {event.memberCount !== null && (
            <span className="flex items-center gap-1.5">
              <UsersIcon className="size-3.5" aria-hidden />
              {event.memberCount} team{" "}
              {event.memberCount === 1 ? "member" : "members"}
            </span>
          )}
        </CardContent>
      </Card>
    </Link>
  );
}
