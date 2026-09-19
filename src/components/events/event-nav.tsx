"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { EventAccess } from "@/server/authz/policies";
import { cn } from "@/lib/utils";

export function EventNav({
  eventId,
  access,
}: {
  eventId: string;
  access: EventAccess;
}) {
  const pathname = usePathname();
  const base = `/events/${eventId}`;
  const items = [
    { href: base, label: "Overview" },
    {
      href: `${base}/photos`,
      label: access === "OWNER" ? "Photos" : "My uploads",
    },
    { href: `${base}/upload`, label: "Upload" },
    ...(access === "OWNER"
      ? [
          { href: `${base}/gallery`, label: "Gallery" },
          { href: `${base}/team`, label: "Team" },
        ]
      : []),
  ];

  return (
    <nav aria-label="Event" className="flex gap-1 overflow-x-auto border-b">
      {items.map((item) => {
        const active = pathname === item.href;
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "-mb-px border-b-2 px-3 py-2 text-sm whitespace-nowrap transition-colors",
              active
                ? "border-primary font-medium text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
