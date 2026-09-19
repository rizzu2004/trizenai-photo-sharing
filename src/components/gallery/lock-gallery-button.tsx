"use client";

import { LogOutIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { lockGalleryAction } from "@/app/gallery/[slug]/actions";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

/** Forgets this browser's access, e.g. on a shared computer. */
export function LockGalleryButton({ slug }: { slug: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <Button
      type="button"
      variant="outline"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          await lockGalleryAction(slug);
          router.refresh();
        })
      }
    >
      {pending ? <Spinner /> : <LogOutIcon aria-hidden />}
      Lock gallery
    </Button>
  );
}
