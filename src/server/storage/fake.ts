import type { StorageClient, StoredObjectInfo } from "./index";

type FakeObject = { body: Uint8Array; contentType: string };

/**
 * In-memory stand-in for R2, used by tests so they never create real objects.
 * `simulateBrowserUpload` plays the part of the browser's PUT to a presigned URL.
 */
export class FakeStorage implements StorageClient {
  readonly objects = new Map<string, FakeObject>();
  readonly deletedKeys: string[] = [];
  readonly presignedPuts: {
    key: string;
    contentType: string;
    contentLength: number;
  }[] = [];
  /** Every key a view URL was issued for, in order. */
  readonly presignedGets: string[] = [];
  /** When set, delete() throws, to exercise cleanup failures. */
  failDeletes = false;

  simulateBrowserUpload(
    key: string,
    body: Uint8Array,
    contentType: string,
  ): void {
    this.objects.set(key, { body, contentType });
  }

  async presignPut(
    key: string,
    options: {
      contentType: string;
      contentLength: number;
      expiresInSeconds: number;
    },
  ): Promise<string> {
    this.presignedPuts.push({
      key,
      contentType: options.contentType,
      contentLength: options.contentLength,
    });
    const query = new URLSearchParams({
      type: options.contentType,
      length: String(options.contentLength),
      expires: String(options.expiresInSeconds),
    });
    return `https://fake-storage.test/put/${encodeURIComponent(key)}?${query}`;
  }

  async presignGet(
    key: string,
    options: { expiresInSeconds: number },
  ): Promise<string> {
    this.presignedGets.push(key);
    return `https://fake-storage.test/get/${encodeURIComponent(key)}?expires=${options.expiresInSeconds}`;
  }

  async head(key: string): Promise<StoredObjectInfo | null> {
    const object = this.objects.get(key);
    return object
      ? { size: object.body.length, contentType: object.contentType }
      : null;
  }

  async readRange(key: string, length: number): Promise<Uint8Array | null> {
    const object = this.objects.get(key);
    return object ? object.body.slice(0, length) : null;
  }

  async delete(key: string): Promise<void> {
    if (this.failDeletes) throw new Error("Simulated storage outage");
    this.objects.delete(key);
    this.deletedKeys.push(key);
  }
}
