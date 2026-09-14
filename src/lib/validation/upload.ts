import { z } from "zod";
import { idSchema } from "./common";

// Upload limits shared by the browser (early feedback) and the server (enforcement).

/** Hard per-photo limit: 20 MB. */
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
/** Maximum photos per signing request (the uploader sends larger selections in chunks). */
export const MAX_FILES_PER_BATCH = 50;
export const MAX_FILENAME_LENGTH = 255;

export const ALLOWED_IMAGE_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;
export type AllowedImageType = (typeof ALLOWED_IMAGE_TYPES)[number];

const EXTENSION_TYPES: Record<string, AllowedImageType> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

/**
 * The content type to declare for a file: the browser-reported type if it is
 * one we accept, otherwise one inferred from the extension. The server later
 * verifies the stored bytes against it, so this is only a hint.
 */
export function inferContentType(file: {
  name: string;
  type: string;
}): AllowedImageType | null {
  if ((ALLOWED_IMAGE_TYPES as readonly string[]).includes(file.type)) {
    return file.type as AllowedImageType;
  }
  if (file.type) return null;
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  return EXTENSION_TYPES[extension] ?? null;
}

/** Display-only filename: no path, no control characters, bounded length. */
export function sanitizeFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const printable = Array.from(base)
    .filter((char) => {
      const code = char.codePointAt(0) ?? 0;
      return code >= 0x20 && code !== 0x7f;
    })
    .join("");
  const cleaned = printable.replace(/\s+/g, " ").trim();
  return (cleaned || "photo").slice(0, MAX_FILENAME_LENGTH);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024)
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export const uploadFileSchema = z.object({
  filename: z
    .string()
    .min(1, "File name is missing")
    .max(1024)
    .transform(sanitizeFilename),
  contentType: z.enum(ALLOWED_IMAGE_TYPES, {
    error: "Only JPEG, PNG and WebP images are allowed",
  }),
  size: z
    .number()
    .int()
    .positive("The file is empty")
    .max(MAX_UPLOAD_BYTES, "The file is larger than 20 MB"),
});

export const createUploadBatchSchema = z.object({
  files: z
    .array(uploadFileSchema)
    .min(1, "Choose at least one photo")
    .max(
      MAX_FILES_PER_BATCH,
      `Upload at most ${MAX_FILES_PER_BATCH} photos at a time`,
    ),
});

export const completeUploadsSchema = z.object({
  photoIds: z
    .array(idSchema)
    .min(1, "No uploads to complete")
    .max(MAX_FILES_PER_BATCH)
    .refine((ids) => new Set(ids).size === ids.length, "Duplicate photo ids"),
});

export type UploadFileInput = z.input<typeof uploadFileSchema>;
export type CreateUploadBatchInput = z.input<typeof createUploadBatchSchema>;
export type CompleteUploadsInput = z.input<typeof completeUploadsSchema>;
