"use client";

import { Button } from "@/components/ui/button";

/** Shown for unexpected server errors. Details are logged server-side only. */
export default function ErrorPage({ retry }: { retry: () => void }) {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 px-4 py-16 text-center">
      <h1 className="text-2xl font-semibold tracking-tight">
        Something went wrong
      </h1>
      <p className="max-w-sm text-sm text-muted-foreground">
        Please try again. If the problem continues, try again in a few minutes.
      </p>
      <Button type="button" onClick={() => retry()}>
        Try again
      </Button>
    </main>
  );
}
