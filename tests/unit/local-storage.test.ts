import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { UPLOAD_URL_TTL_SECONDS, VIEW_URL_TTL_SECONDS } from "@/server/storage";
import {
  createLocalStorage,
  isValidStorageKey,
  putObject,
  readObject,
  resolveObjectPath,
  signFields,
  verifySignedRequest,
} from "@/server/storage/local";
import { deriveSubkey } from "@/server/secrets";

const signingKey = deriveSubkey(
  "unit-test-master-secret-0123456789abcdef",
  "local-storage-url",
);
const otherKey = deriveSubkey(
  "a-completely-different-master-secret-00",
  "local-storage-url",
);
const KEY = "events/evt123/photos/pho456";
const BASE_URL = "http://localhost:3000";

let rootDir: string;
let storage: ReturnType<typeof createLocalStorage>;

beforeEach(async () => {
  rootDir = await mkdtemp(path.join(tmpdir(), "snaps-storage-"));
  storage = createLocalStorage({ rootDir, baseUrl: BASE_URL, signingKey });
});

afterEach(async () => {
  await rm(rootDir, { recursive: true, force: true });
});

const paramsOf = (url: string) => new URL(url).searchParams;

describe("isValidStorageKey / resolveObjectPath", () => {
  it("accepts the keys the server builds", () => {
    expect(isValidStorageKey(KEY)).toBe(true);
    expect(resolveObjectPath(rootDir, KEY)).toBe(
      path.join(rootDir, "events", "evt123", "photos", "pho456"),
    );
  });

  it.each([
    "../../etc/passwd",
    "events/../../../secrets",
    "events/evt1/../../..",
    "/etc/passwd",
    "C:\\Windows\\System32\\config",
    "events\\evt1\\photos\\x",
    "events//photos/x",
    "",
    ".",
    "..",
    "events/evt1/photos/%2e%2e%2fx",
    "events/evt1/photos/x?y",
    `${"a/".repeat(9)}x`,
    `events/${"a".repeat(65)}/photos/x`,
  ])("refuses to resolve %j", (key) => {
    expect(isValidStorageKey(key)).toBe(false);
    expect(resolveObjectPath(rootDir, key)).toBeNull();
  });

  it("never returns a path outside the root", () => {
    for (const key of ["../outside", "a/../../outside"]) {
      const resolved = resolveObjectPath(rootDir, key);
      expect(resolved).toBeNull();
    }
  });
});

describe("signed URLs", () => {
  it("signs a PUT with the exact type and length", async () => {
    const url = await storage.presignPut(KEY, {
      contentType: "image/jpeg",
      contentLength: 1234,
      expiresInSeconds: UPLOAD_URL_TTL_SECONDS,
    });

    expect(url.startsWith(`${BASE_URL}/api/local-storage/${KEY}?`)).toBe(true);
    const params = paramsOf(url);
    expect(params.get("ct")).toBe("image/jpeg");
    expect(params.get("len")).toBe("1234");
    expect(
      verifySignedRequest(signingKey, { method: "PUT", key: KEY, params }).ok,
    ).toBe(true);
  });

  it("signs a GET without type or length", async () => {
    const url = await storage.presignGet(KEY, {
      expiresInSeconds: VIEW_URL_TTL_SECONDS,
    });
    const params = paramsOf(url);

    expect(params.get("ct")).toBeNull();
    expect(params.get("len")).toBeNull();
    expect(
      verifySignedRequest(signingKey, { method: "GET", key: KEY, params }).ok,
    ).toBe(true);
  });

  it("rejects a PUT signature replayed as a GET and vice versa", async () => {
    const put = paramsOf(
      await storage.presignPut(KEY, {
        contentType: "image/jpeg",
        contentLength: 10,
        expiresInSeconds: 600,
      }),
    );
    const get = paramsOf(
      await storage.presignGet(KEY, { expiresInSeconds: 600 }),
    );

    expect(
      verifySignedRequest(signingKey, { method: "GET", key: KEY, params: put }),
    ).toMatchObject({ ok: false });
    expect(
      verifySignedRequest(signingKey, { method: "PUT", key: KEY, params: get }),
    ).toMatchObject({ ok: false, reason: "malformed" });
  });

  it("rejects tampering with the key, type, length or expiry", async () => {
    const url = await storage.presignPut(KEY, {
      contentType: "image/jpeg",
      contentLength: 1234,
      expiresInSeconds: 600,
    });
    const check = (key: string, mutate: (p: URLSearchParams) => void) => {
      const params = paramsOf(url);
      mutate(params);
      return verifySignedRequest(signingKey, { method: "PUT", key, params });
    };

    // Another object's key with this object's signature.
    expect(check("events/evt123/photos/other", () => {})).toMatchObject({
      ok: false,
      reason: "bad-signature",
    });
    // A bigger file than was reserved against the storage budget.
    expect(check(KEY, (p) => p.set("len", "99999999"))).toMatchObject({
      ok: false,
      reason: "bad-signature",
    });
    // A different content type.
    expect(check(KEY, (p) => p.set("ct", "text/html"))).toMatchObject({
      ok: false,
      reason: "bad-signature",
    });
    // A later expiry.
    expect(check(KEY, (p) => p.set("exp", String(2 ** 40)))).toMatchObject({
      ok: false,
      reason: "bad-signature",
    });
    // A forged signature.
    expect(check(KEY, (p) => p.set("sig", "AAAA"))).toMatchObject({
      ok: false,
      reason: "bad-signature",
    });
  });

  it("rejects a signature made with another secret", async () => {
    const other = createLocalStorage({
      rootDir,
      baseUrl: BASE_URL,
      signingKey: otherKey,
    });
    const params = paramsOf(
      await other.presignGet(KEY, { expiresInSeconds: 600 }),
    );

    expect(
      verifySignedRequest(signingKey, { method: "GET", key: KEY, params }),
    ).toMatchObject({ ok: false, reason: "bad-signature" });
  });

  it("expires", async () => {
    const params = paramsOf(
      await storage.presignGet(KEY, { expiresInSeconds: 60 }),
    );
    const atSecond = (seconds: number) =>
      verifySignedRequest(signingKey, {
        method: "GET",
        key: KEY,
        params,
        nowMs: Date.now() + seconds * 1000,
      });

    expect(atSecond(59).ok).toBe(true);
    expect(atSecond(61)).toMatchObject({ ok: false, reason: "expired" });
  });

  it("rejects malformed and missing parameters", () => {
    const base = () =>
      new URLSearchParams({
        exp: "99999999999",
        sig: "AAAA",
        ct: "image/jpeg",
        len: "5",
      });
    const verify = (mutate: (p: URLSearchParams) => void) => {
      const params = base();
      mutate(params);
      return verifySignedRequest(signingKey, {
        method: "PUT",
        key: KEY,
        params,
      });
    };

    expect(verify((p) => p.delete("sig"))).toMatchObject({
      ok: false,
      reason: "malformed",
    });
    expect(verify((p) => p.delete("exp"))).toMatchObject({
      ok: false,
      reason: "malformed",
    });
    expect(verify((p) => p.set("exp", "not-a-number"))).toMatchObject({
      ok: false,
      reason: "malformed",
    });
    expect(verify((p) => p.set("len", "0"))).toMatchObject({
      ok: false,
      reason: "malformed",
    });
    expect(verify((p) => p.set("len", "-5"))).toMatchObject({
      ok: false,
      reason: "malformed",
    });
    expect(verify((p) => p.delete("ct"))).toMatchObject({
      ok: false,
      reason: "malformed",
    });
    expect(verify((p) => p.set("ct", "x".repeat(200)))).toMatchObject({
      ok: false,
      reason: "malformed",
    });
  });

  it("refuses an invalid key before looking at the signature", () => {
    const fields = {
      method: "GET" as const,
      key: "../../etc/passwd",
      expiresAt: Math.floor(Date.now() / 1000) + 600,
    };
    const params = new URLSearchParams({
      exp: String(fields.expiresAt),
      sig: signFields(signingKey, fields),
    });

    expect(
      verifySignedRequest(signingKey, {
        method: "GET",
        key: fields.key,
        params,
      }),
    ).toMatchObject({ ok: false, reason: "invalid-key" });
  });
});

describe("object operations", () => {
  const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

  it("writes, reads, heads and deletes an object", async () => {
    await putObject(rootDir, KEY, bytes, "image/jpeg");

    expect(await storage.head(KEY)).toEqual({
      size: 8,
      contentType: "image/jpeg",
    });
    expect(await storage.readRange(KEY, 4)).toEqual(bytes.slice(0, 4));
    expect(await readObject(rootDir, KEY)).toMatchObject({
      contentType: "image/jpeg",
    });

    await storage.delete(KEY);
    expect(await storage.head(KEY)).toBeNull();
    expect(await storage.readRange(KEY, 4)).toBeNull();
    expect(await readObject(rootDir, KEY)).toBeNull();
  });

  it("reports missing objects as null and tolerates deleting them", async () => {
    expect(await storage.head(KEY)).toBeNull();
    expect(await storage.readRange(KEY, 4)).toBeNull();
    await expect(storage.delete(KEY)).resolves.toBeUndefined();
  });

  it("keeps every file inside the storage root", async () => {
    await putObject(rootDir, KEY, bytes, "image/jpeg");
    const written = path.join(rootDir, "events", "evt123", "photos", "pho456");

    expect(await readFile(written)).toEqual(Buffer.from(bytes));
    expect(await readFile(written + ".type", "utf8")).toBe("image/jpeg");
  });

  it("refuses every operation on an invalid key", async () => {
    const bad = "../escape";
    await expect(
      putObject(rootDir, bad, bytes, "image/jpeg"),
    ).rejects.toThrow();
    await expect(storage.head(bad)).rejects.toThrow();
    await expect(storage.readRange(bad, 4)).rejects.toThrow();
    await expect(storage.delete(bad)).rejects.toThrow();
    await expect(
      storage.presignPut(bad, {
        contentType: "image/jpeg",
        contentLength: 1,
        expiresInSeconds: 60,
      }),
    ).rejects.toThrow();
    await expect(
      storage.presignGet(bad, { expiresInSeconds: 60 }),
    ).rejects.toThrow();
    expect(await readObject(rootDir, bad)).toBeNull();
  });

  it("falls back to a generic type when the sidecar is missing", async () => {
    await putObject(rootDir, KEY, bytes, "image/jpeg");
    await rm(path.join(rootDir, "events/evt123/photos/pho456.type"));

    expect(await storage.head(KEY)).toEqual({ size: 8, contentType: null });
    expect((await readObject(rootDir, KEY))?.contentType).toBe(
      "application/octet-stream",
    );
  });

  it("overwrites an object and its type on re-upload", async () => {
    await putObject(rootDir, KEY, bytes, "image/jpeg");
    await putObject(rootDir, KEY, new Uint8Array([1, 2]), "image/png");

    expect(await storage.head(KEY)).toEqual({
      size: 2,
      contentType: "image/png",
    });
  });

  it("does not read a file that sits outside the root through a sidecar name", async () => {
    await writeFile(path.join(rootDir, "..", "snaps-outside.txt"), "secret");
    expect(await readObject(rootDir, "snaps-outside.txt")).toBeNull();
    await rm(path.join(rootDir, "..", "snaps-outside.txt"), { force: true });
  });
});
