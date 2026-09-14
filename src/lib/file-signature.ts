/**
 * Magic-byte sniffing for the image types we accept. A declared Content-Type
 * is client input, so uploads are checked against the bytes that actually
 * arrived in storage before a photo counts as uploaded.
 */

export type ImageContentType = "image/jpeg" | "image/png" | "image/webp";

/** Bytes needed to identify every supported type (WebP needs 12). */
export const SIGNATURE_BYTES_NEEDED = 12;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff];
const RIFF_SIGNATURE = [0x52, 0x49, 0x46, 0x46]; // "RIFF"
const WEBP_SIGNATURE = [0x57, 0x45, 0x42, 0x50]; // "WEBP"

function startsWith(
  bytes: Uint8Array,
  signature: number[],
  offset = 0,
): boolean {
  if (bytes.length < offset + signature.length) return false;
  return signature.every((byte, index) => bytes[offset + index] === byte);
}

/** The image type these bytes really are, or null if unrecognised. */
export function detectImageType(bytes: Uint8Array): ImageContentType | null {
  if (startsWith(bytes, PNG_SIGNATURE)) return "image/png";
  if (startsWith(bytes, JPEG_SIGNATURE)) return "image/jpeg";
  if (
    startsWith(bytes, RIFF_SIGNATURE) &&
    startsWith(bytes, WEBP_SIGNATURE, 8)
  ) {
    return "image/webp";
  }
  return null;
}

/** True when the bytes match the type the uploader claimed. */
export function bytesMatchContentType(
  bytes: Uint8Array,
  declared: string,
): boolean {
  const detected = detectImageType(bytes);
  return detected !== null && detected === declared;
}
