import { redirect } from "next/navigation";
import { Brand } from "@/components/brand";
import { getCurrentUser } from "@/server/auth/session";

export default async function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Already signed in: the auth pages have nothing to offer.
  if (await getCurrentUser()) redirect("/dashboard");

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-6 bg-muted/40 px-4 py-12">
      <Brand />
      <main className="w-full max-w-sm">{children}</main>
    </div>
  );
}
