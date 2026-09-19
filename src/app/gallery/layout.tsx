import type { Metadata } from "next";
import { Brand } from "@/components/brand";

// Customer galleries are private: never indexed, and the page title reveals
// nothing about the event (link previews in chat apps show only this).
export const metadata: Metadata = {
  title: "Private gallery",
  robots: { index: false, follow: false, nocache: true },
};

export default function GalleryLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-1 flex-col">
      <header className="border-b">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center px-4 sm:px-6">
          <Brand href={null} />
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-4 py-8 sm:px-6">
        {children}
      </main>
    </div>
  );
}
