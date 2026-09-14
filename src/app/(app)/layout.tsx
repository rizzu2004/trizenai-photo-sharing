import Link from "next/link";
import { Brand } from "@/components/brand";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Role } from "@/generated/prisma/enums";
import { roleLabel } from "@/lib/format";
import { requireUser } from "@/server/auth/session";
import { UserMenu } from "./user-menu";

/** Authenticated area. The session is re-validated on the server for every render. */
export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await requireUser();

  return (
    <div className="flex flex-1 flex-col">
      <header className="border-b">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center gap-4 px-4 sm:px-6">
          <Brand href="/dashboard" />
          <nav className="flex items-center gap-1" aria-label="Main">
            <Button asChild variant="ghost" size="sm">
              <Link href="/dashboard">
                {user.role === Role.ADMIN ? "Events" : "My events"}
              </Link>
            </Button>
            {user.role === Role.ADMIN && (
              <Button asChild variant="ghost" size="sm">
                <Link href="/team">Team</Link>
              </Button>
            )}
          </nav>
          <div className="ml-auto flex items-center gap-3">
            <Badge variant="secondary" className="hidden sm:inline-flex">
              {roleLabel(user.role)}
            </Badge>
            <UserMenu name={user.name} email={user.email} />
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6">
        {children}
      </main>
    </div>
  );
}
