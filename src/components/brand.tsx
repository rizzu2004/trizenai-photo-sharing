import { CameraIcon } from "lucide-react";
import Link from "next/link";

/** The app's logo and name. Pass `href={null}` for a plain, non-link logo. */
export function Brand({ href = "/" }: { href?: string | null }) {
  const content = (
    <>
      <span className="flex size-7 items-center justify-center rounded-lg bg-primary text-primary-foreground">
        <CameraIcon className="size-4" aria-hidden />
      </span>
      TrizenAI Photos
    </>
  );
  const className = "flex items-center gap-2 font-semibold tracking-tight";

  return href === null ? (
    <span className={className}>{content}</span>
  ) : (
    <Link href={href} className={className}>
      {content}
    </Link>
  );
}
