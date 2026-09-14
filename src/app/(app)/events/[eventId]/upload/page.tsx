import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { Uploader } from "@/components/upload/uploader";
import { loadEvent } from "../data";

export const metadata: Metadata = { title: "Upload photos" };

export default async function EventUploadPage({
  params,
}: PageProps<"/events/[eventId]/upload">) {
  const { eventId } = await params;
  const { event } = await loadEvent(eventId);

  return (
    <section className="space-y-4">
      <PageHeader
        as="h2"
        title="Upload photos"
        description={
          event.access === "OWNER"
            ? "Add photos to this event. Your team's uploads appear alongside yours."
            : "Your photos go straight to secure storage. Only you and the event's admin can see them."
        }
      />
      <Uploader eventId={event.id} />
    </section>
  );
}
