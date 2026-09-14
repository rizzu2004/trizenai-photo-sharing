import { UserMinusIcon, UsersIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ConfirmActionButton } from "@/components/confirm-action-button";
import { PageHeader } from "@/components/page-header";
import { AssignMemberForm } from "@/components/team/assign-member-form";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatEventDate } from "@/lib/format";
import { orNotFound } from "@/server/auth/session";
import { listEventMembers, listTeamMembers } from "@/server/services/team";
import { removeMemberAction } from "../actions";
import { loadEvent } from "../data";

export const metadata: Metadata = { title: "Event team" };

export default async function EventTeamPage({
  params,
}: PageProps<"/events/[eventId]/team">) {
  const { eventId } = await params;
  const { user, event } = await loadEvent(eventId);
  if (event.access !== "OWNER") notFound();

  const [assigned, team] = await Promise.all([
    orNotFound(listEventMembers(user, eventId)),
    listTeamMembers(user),
  ]);
  const assignedIds = new Set(assigned.map((member) => member.userId));
  const candidates = team
    .filter((member) => !assignedIds.has(member.id))
    .map(({ id, name, email }) => ({ id, name, email }));

  return (
    <section className="space-y-6">
      <PageHeader
        as="h2"
        title="Event team"
        description="Assigned team members can upload photos to this event and see their own uploads."
      />

      <Card>
        <CardHeader>
          <CardTitle>Add a team member</CardTitle>
          <CardDescription>
            Choose from your team. New people need an account first:{" "}
            <Link
              href="/team"
              className="font-medium text-foreground underline-offset-4 hover:underline"
            >
              manage your team
            </Link>
            .
          </CardDescription>
        </CardHeader>
        <CardContent>
          <AssignMemberForm eventId={eventId} candidates={candidates} />
        </CardContent>
      </Card>

      {assigned.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <UsersIcon />
            </EmptyMedia>
            <EmptyTitle>No one assigned yet</EmptyTitle>
            <EmptyDescription>
              Assign team members so they can upload photos to this event.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="overflow-x-auto rounded-xl border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Assigned</TableHead>
                <TableHead className="text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {assigned.map((member) => (
                <TableRow key={member.userId}>
                  <TableCell className="font-medium">{member.name}</TableCell>
                  <TableCell>{member.email}</TableCell>
                  <TableCell>{formatEventDate(member.addedAt)}</TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end">
                      <ConfirmActionButton
                        label={
                          <>
                            <UserMinusIcon aria-hidden />
                            Remove
                          </>
                        }
                        title={`Remove ${member.name} from this event?`}
                        description="They will lose access to the event. Photos they already uploaded stay with the event."
                        confirmLabel="Remove"
                        action={removeMemberAction.bind(null, {
                          eventId,
                          userId: member.userId,
                        })}
                      />
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  );
}
