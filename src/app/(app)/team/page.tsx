import { UsersIcon } from "lucide-react";
import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { CreateTeamMemberForm } from "@/components/team/create-team-member-form";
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
import { requireAdmin } from "@/server/auth/session";
import { listTeamMembers } from "@/server/services/team";

export const metadata: Metadata = { title: "Team" };

export default async function TeamPage() {
  const user = await requireAdmin();
  const members = await listTeamMembers(user);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Your team"
        description="Team members sign in to upload photos to the events you assign them to. They can only see their own uploads."
      />

      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Add a team member</CardTitle>
            <CardDescription>
              Create their login, then assign them to events.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <CreateTeamMemberForm />
          </CardContent>
        </Card>

        <div className="lg:col-span-3">
          {members.length === 0 ? (
            <Empty className="h-full border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <UsersIcon />
                </EmptyMedia>
                <EmptyTitle>No team members yet</EmptyTitle>
                <EmptyDescription>
                  People you add will appear here.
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
                    <TableHead className="text-right">Events</TableHead>
                    <TableHead className="text-right">Photos</TableHead>
                    <TableHead>Added</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {members.map((member) => (
                    <TableRow key={member.id}>
                      <TableCell className="font-medium">
                        {member.name}
                      </TableCell>
                      <TableCell>{member.email}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {member.eventCount}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {member.photoCount}
                      </TableCell>
                      <TableCell>{formatEventDate(member.createdAt)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
