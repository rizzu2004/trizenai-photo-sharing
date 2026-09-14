import { ArrowLeftIcon, CalendarIcon } from "lucide-react";
import Link from "next/link";
import { EventNav } from "@/components/events/event-nav";
import { formatEventDate } from "@/lib/format";
import { loadEvent } from "./data";

export default async function EventLayout({
  children,
  params,
}: LayoutProps<"/events/[eventId]">) {
  const { eventId } = await params;
  const { event } = await loadEvent(eventId);

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Link
          href="/dashboard"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeftIcon className="size-3.5" aria-hidden />
          All events
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight">{event.name}</h1>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <CalendarIcon className="size-3.5" aria-hidden />
            {event.eventDate ? formatEventDate(event.eventDate) : "No date set"}
          </span>
          {event.access === "MEMBER" && (
            <span>Managed by {event.ownerName}</span>
          )}
        </p>
      </div>
      <EventNav eventId={event.id} access={event.access} />
      {children}
    </div>
  );
}
