import { ImageOffIcon } from "lucide-react";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";

/**
 * Shown for unknown, mistyped and unpublished galleries alike, so a link
 * never reveals whether a gallery exists.
 */
export default function GalleryNotFound() {
  return (
    <div className="flex flex-1 items-center justify-center">
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <ImageOffIcon />
          </EmptyMedia>
          <EmptyTitle>This gallery isn&apos;t available</EmptyTitle>
          <EmptyDescription>
            The link may be incorrect, or the gallery is no longer shared.
            Please contact the person who sent it to you.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    </div>
  );
}
