"use client";

import {
  CheckCircle2Icon,
  ImagePlusIcon,
  RotateCcwIcon,
  UploadIcon,
  XCircleIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { chunk, mapWithConcurrency } from "@/lib/concurrency";
import {
  ALLOWED_IMAGE_TYPES,
  formatBytes,
  inferContentType,
  MAX_FILES_PER_BATCH,
  MAX_UPLOAD_BYTES,
  type AllowedImageType,
} from "@/lib/validation/upload";
import { cn } from "@/lib/utils";

/** Parallel uploads to storage per batch. */
const PUT_CONCURRENCY = 4;
/** Upper bound on files queued at once in the browser. */
const MAX_QUEUED_FILES = 500;

type ItemStatus =
  "ready" | "invalid" | "uploading" | "verifying" | "done" | "failed";

type UploadItem = {
  key: string;
  file: File;
  contentType: AllowedImageType | null;
  status: ItemStatus;
  progress: number;
  message: string | null;
};

type SignedUpload = { photoId: string; uploadUrl: string; contentType: string };
type UploadResult =
  | { photoId: string; status: "UPLOADED" }
  | { photoId: string; status: "FAILED"; error: string };

function describeProblem(file: File, type: AllowedImageType | null) {
  if (!type) return "Only JPEG, PNG and WebP images are allowed.";
  if (file.size === 0) return "The file is empty.";
  if (file.size > MAX_UPLOAD_BYTES) return "The file is larger than 20 MB.";
  return null;
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await response.json().catch(() => null)) as {
    error?: { message?: string };
  } | null;
  if (!response.ok) {
    throw new Error(
      data?.error?.message ?? `Request failed (HTTP ${response.status}).`,
    );
  }
  return data as T;
}

/**
 * PUTs the file straight to storage with the presigned URL. XHR (not fetch)
 * because it reports upload progress. The Content-Type and the file's exact
 * byte length are part of the signature, so nothing else is accepted.
 */
function putToStorage(
  url: string,
  file: File,
  contentType: string,
  onProgress: (fraction: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("PUT", url);
    request.setRequestHeader("Content-Type", contentType);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    request.onload = () =>
      request.status >= 200 && request.status < 300
        ? resolve()
        : reject(
            new Error(`Storage rejected the file (HTTP ${request.status}).`),
          );
    request.onerror = () =>
      reject(new Error("Network error while uploading. Please retry."));
    request.onabort = () => reject(new Error("Upload cancelled."));
    request.send(file);
  });
}

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : "Something went wrong.";

export function Uploader({ eventId }: { eventId: string }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<UploadItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  // Warn before leaving the page mid-upload.
  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  const update = (key: string, patch: Partial<UploadItem>) =>
    setItems((current) =>
      current.map((item) => (item.key === key ? { ...item, ...patch } : item)),
    );

  function addFiles(files: FileList | File[]) {
    setNotice(null);
    const incoming = Array.from(files).map((file): UploadItem => {
      const contentType = inferContentType(file);
      const problem = describeProblem(file, contentType);
      return {
        key: crypto.randomUUID(),
        file,
        contentType,
        status: problem ? "invalid" : "ready",
        progress: 0,
        message: problem,
      };
    });
    const room = Math.max(0, MAX_QUEUED_FILES - items.length);
    if (incoming.length > room) {
      setNotice(
        `You can queue up to ${MAX_QUEUED_FILES} photos at a time; the rest were not added.`,
      );
    }
    setItems((current) => [...current, ...incoming.slice(0, room)]);
  }

  /** Sign → PUT → complete for one batch. Returns false to stop further batches. */
  async function uploadBatch(batch: UploadItem[]): Promise<boolean> {
    for (const item of batch) {
      update(item.key, { status: "uploading", progress: 0, message: null });
    }

    let signed: SignedUpload[];
    try {
      const response = await postJson<{ uploads: SignedUpload[] }>(
        `/api/events/${eventId}/uploads`,
        {
          files: batch.map((item) => ({
            filename: item.file.name,
            contentType: item.contentType,
            size: item.file.size,
          })),
        },
      );
      signed = response.uploads;
    } catch (error) {
      for (const item of batch) {
        update(item.key, { status: "failed", message: messageOf(error) });
      }
      setNotice(messageOf(error));
      return false;
    }

    const putFailed = new Set<string>();
    await mapWithConcurrency(batch, PUT_CONCURRENCY, async (item, index) => {
      const upload = signed[index];
      if (!upload) return;
      try {
        await putToStorage(
          upload.uploadUrl,
          item.file,
          upload.contentType,
          (progress) => update(item.key, { progress }),
        );
        update(item.key, { status: "verifying", progress: 1 });
      } catch (error) {
        putFailed.add(upload.photoId);
        update(item.key, { status: "failed", message: messageOf(error) });
      }
    });

    // Complete every signed photo: verified files become visible, and the
    // server cleans up (and stops reserving storage for) the ones that failed.
    try {
      const { results } = await postJson<{ results: UploadResult[] }>(
        "/api/photos/complete",
        { photoIds: signed.map((upload) => upload.photoId) },
      );
      results.forEach((result) => {
        const item =
          batch[signed.findIndex((u) => u.photoId === result.photoId)];
        if (!item || putFailed.has(result.photoId)) return;
        update(
          item.key,
          result.status === "UPLOADED"
            ? { status: "done", message: null }
            : { status: "failed", message: result.error },
        );
      });
    } catch (error) {
      batch.forEach((item, index) => {
        const upload = signed[index];
        if (upload && !putFailed.has(upload.photoId)) {
          update(item.key, { status: "failed", message: messageOf(error) });
        }
      });
    }
    return true;
  }

  async function upload(keys: string[]) {
    const queue = items.filter((item) => keys.includes(item.key));
    if (queue.length === 0) return;
    setBusy(true);
    setNotice(null);
    try {
      for (const batch of chunk(queue, MAX_FILES_PER_BATCH)) {
        if (!(await uploadBatch(batch))) break;
      }
    } finally {
      setBusy(false);
      router.refresh();
    }
  }

  const ready = items.filter((item) => item.status === "ready");
  const failed = items.filter((item) => item.status === "failed");
  const done = items.filter((item) => item.status === "done");
  const invalid = items.filter((item) => item.status === "invalid");

  return (
    <div className="space-y-4">
      <div
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          if (!busy) addFiles(event.dataTransfer.files);
        }}
        className={cn(
          "flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed p-8 text-center transition-colors",
          dragging ? "border-primary bg-muted/60" : "border-border",
        )}
      >
        <ImagePlusIcon className="size-8 text-muted-foreground" aria-hidden />
        <div className="space-y-1">
          <p className="font-medium">Drag photos here, or choose files</p>
          <p className="text-sm text-muted-foreground">
            JPEG, PNG or WebP, up to 20 MB each. Large selections upload{" "}
            {MAX_FILES_PER_BATCH} at a time.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => inputRef.current?.click()}
        >
          Choose photos
        </Button>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={ALLOWED_IMAGE_TYPES.join(",")}
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(event) => {
            if (event.target.files) addFiles(event.target.files);
            event.target.value = "";
          }}
        />
      </div>

      {notice && (
        <Alert variant="destructive">
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      )}

      {items.length > 0 && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground" aria-live="polite">
              {done.length} uploaded · {failed.length} failed
              {invalid.length > 0 && ` · ${invalid.length} not allowed`}
              {ready.length > 0 && ` · ${ready.length} ready`}
            </p>
            <div className="flex flex-wrap gap-2">
              {failed.length > 0 && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    const keys = failed.map((item) => item.key);
                    setItems((current) =>
                      current.map((item) =>
                        keys.includes(item.key)
                          ? {
                              ...item,
                              status: "ready",
                              progress: 0,
                              message: null,
                            }
                          : item,
                      ),
                    );
                    void upload(keys);
                  }}
                >
                  <RotateCcwIcon aria-hidden />
                  Retry failed
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() =>
                  setItems((current) =>
                    current.filter(
                      (item) =>
                        item.status === "ready" || item.status === "failed",
                    ),
                  )
                }
              >
                Clear finished
              </Button>
              <Button
                type="button"
                disabled={busy || ready.length === 0}
                onClick={() => void upload(ready.map((item) => item.key))}
              >
                <UploadIcon aria-hidden />
                {busy
                  ? "Uploading…"
                  : `Upload ${ready.length} ${ready.length === 1 ? "photo" : "photos"}`}
              </Button>
            </div>
          </div>

          <ul className="divide-y rounded-xl border">
            {items.map((item) => (
              <li key={item.key} className="flex items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center justify-between gap-3">
                    <p
                      className="truncate text-sm font-medium"
                      title={item.file.name}
                    >
                      {item.file.name}
                    </p>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {formatBytes(item.file.size)}
                    </span>
                  </div>
                  {item.status === "uploading" && (
                    <Progress
                      value={Math.round(item.progress * 100)}
                      aria-label={`Uploading ${item.file.name}`}
                    />
                  )}
                  {item.message && (
                    <p
                      className={cn(
                        "text-xs",
                        item.status === "failed" || item.status === "invalid"
                          ? "text-destructive"
                          : "text-muted-foreground",
                      )}
                    >
                      {item.message}
                    </p>
                  )}
                </div>
                <StatusBadge status={item.status} />
                {(item.status === "ready" || item.status === "invalid") &&
                  !busy && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Remove ${item.file.name}`}
                      onClick={() =>
                        setItems((current) =>
                          current.filter(
                            (candidate) => candidate.key !== item.key,
                          ),
                        )
                      }
                    >
                      <XCircleIcon aria-hidden />
                    </Button>
                  )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function StatusBadge({ status }: { status: ItemStatus }) {
  switch (status) {
    case "done":
      return (
        <Badge variant="secondary" className="gap-1">
          <CheckCircle2Icon aria-hidden />
          Uploaded
        </Badge>
      );
    case "failed":
      return <Badge variant="destructive">Failed</Badge>;
    case "invalid":
      return <Badge variant="destructive">Not allowed</Badge>;
    case "uploading":
      return <Badge variant="outline">Uploading</Badge>;
    case "verifying":
      return <Badge variant="outline">Verifying</Badge>;
    default:
      return <Badge variant="outline">Ready</Badge>;
  }
}
