import { ImagesIcon, LockKeyholeIcon, UploadIcon } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Brand } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { getCurrentUser } from "@/server/auth/session";

const steps = [
  {
    icon: UploadIcon,
    title: "Your team uploads",
    description:
      "Photographers assigned to an event upload their shots directly to secure storage.",
  },
  {
    icon: ImagesIcon,
    title: "You curate",
    description:
      "Review every upload for the event and select the photos worth sharing.",
  },
  {
    icon: LockKeyholeIcon,
    title: "Clients view with a PIN",
    description:
      "Publish a gallery and share a link and PIN. No account needed to view.",
  },
];

export default async function HomePage() {
  if (await getCurrentUser()) redirect("/dashboard");

  return (
    <div className="flex flex-1 flex-col">
      <header className="mx-auto flex w-full max-w-6xl items-center justify-between px-4 py-4 sm:px-6">
        <Brand />
        <Button asChild variant="ghost">
          <Link href="/login">Sign in</Link>
        </Button>
      </header>

      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col justify-center gap-12 px-4 py-16 sm:px-6">
        <section className="max-w-2xl space-y-5">
          <h1 className="text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
            Event photos, from your team to your clients.
          </h1>
          <p className="text-lg text-muted-foreground">
            Collect uploads from your photography team, pick the best shots, and
            publish a PIN-protected gallery your clients can open with a link.
          </p>
          <div className="flex flex-wrap gap-3">
            <Button asChild size="lg">
              <Link href="/register">Create an admin account</Link>
            </Button>
            <Button asChild size="lg" variant="outline">
              <Link href="/login">Sign in</Link>
            </Button>
          </div>
        </section>

        <ol className="grid gap-4 sm:grid-cols-3">
          {steps.map((step, index) => (
            <li key={step.title} className="rounded-xl border p-5">
              <step.icon
                className="mb-3 size-5 text-muted-foreground"
                aria-hidden
              />
              <p className="text-sm text-muted-foreground">Step {index + 1}</p>
              <h2 className="font-medium">{step.title}</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {step.description}
              </p>
            </li>
          ))}
        </ol>
      </main>
    </div>
  );
}
