/**
 * Object keys are always built on the server from ids we generated, never
 * from client input, so a filename can never escape its event's prefix.
 */
export function photoStorageKey(eventId: string, photoId: string): string {
  assertKeySegment(eventId, "eventId");
  assertKeySegment(photoId, "photoId");
  return `events/${eventId}/photos/${photoId}`;
}

function assertKeySegment(value: string, label: string): void {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(value)) {
    throw new Error(`Refusing to build a storage key from an invalid ${label}`);
  }
}
