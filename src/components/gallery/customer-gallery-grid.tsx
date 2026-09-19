"use client";

import { ChevronLeftIcon, ChevronRightIcon, XIcon } from "lucide-react";
import { Dialog } from "radix-ui";
import { useState } from "react";
import { Button } from "@/components/ui/button";

type Photo = { id: string; viewUrl: string };

/** Responsive photo grid with a keyboard-friendly lightbox. */
export function CustomerGalleryGrid({ photos }: { photos: Photo[] }) {
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const current = openIndex === null ? null : photos[openIndex];

  const step = (delta: number) =>
    setOpenIndex((index) =>
      index === null ? null : (index + delta + photos.length) % photos.length,
    );

  return (
    <>
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3 lg:grid-cols-4">
        {photos.map((photo, index) => (
          <li key={photo.id}>
            <button
              type="button"
              onClick={() => setOpenIndex(index)}
              className="block aspect-square w-full overflow-hidden rounded-lg bg-muted outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              aria-label={`Open photo ${index + 1} of ${photos.length}`}
            >
              {/* Presigned, short-lived URLs from private storage: a plain lazy img. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={photo.viewUrl}
                alt=""
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
                className="size-full object-cover transition-transform duration-300 hover:scale-[1.02]"
              />
            </button>
          </li>
        ))}
      </ul>

      <Dialog.Root
        open={current !== null && current !== undefined}
        onOpenChange={(open) => !open && setOpenIndex(null)}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/90" />
          <Dialog.Content
            className="fixed inset-0 z-50 flex flex-col outline-none"
            onKeyDown={(event) => {
              if (event.key === "ArrowRight") step(1);
              if (event.key === "ArrowLeft") step(-1);
            }}
          >
            <div className="flex items-center justify-between p-3 text-white">
              <Dialog.Title className="text-sm">
                Photo {(openIndex ?? 0) + 1} of {photos.length}
              </Dialog.Title>
              <Dialog.Description className="sr-only">
                Use the left and right arrow keys to move between photos.
              </Dialog.Description>
              <Dialog.Close asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-white hover:bg-white/10 hover:text-white"
                  aria-label="Close"
                >
                  <XIcon aria-hidden />
                </Button>
              </Dialog.Close>
            </div>
            <div className="relative flex min-h-0 flex-1 items-center justify-center px-2 pb-4 sm:px-16">
              {current && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  key={current.id}
                  src={current.viewUrl}
                  alt={`Photo ${(openIndex ?? 0) + 1} of ${photos.length}`}
                  referrerPolicy="no-referrer"
                  className="max-h-full max-w-full object-contain"
                />
              )}
              {photos.length > 1 && (
                <>
                  <Button
                    variant="ghost"
                    size="icon-lg"
                    className="absolute top-1/2 left-2 -translate-y-1/2 text-white hover:bg-white/10 hover:text-white"
                    aria-label="Previous photo"
                    onClick={() => step(-1)}
                  >
                    <ChevronLeftIcon aria-hidden />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-lg"
                    className="absolute top-1/2 right-2 -translate-y-1/2 text-white hover:bg-white/10 hover:text-white"
                    aria-label="Next photo"
                    onClick={() => step(1)}
                  >
                    <ChevronRightIcon aria-hidden />
                  </Button>
                </>
              )}
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
