import "server-only";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { StorageClient } from "./index";

export type R2Config = {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
};

/** Cloudflare R2 through its S3-compatible API. The bucket stays private. */
export function createR2Storage(config: R2Config): StorageClient {
  return createS3Storage({
    ...config,
    region: "auto",
    endpoint: `https://${config.accountId}.r2.cloudflarestorage.com`,
  });
}

type S3Config = Omit<R2Config, "accountId"> & {
  endpoint: string;
  region: string;
  forcePathStyle?: boolean;
};

export function createS3Storage(config: S3Config): StorageClient {
  const client = new S3Client({
    region: config.region,
    endpoint: config.endpoint,
    forcePathStyle: config.forcePathStyle,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
    // Only send checksums when an operation requires them. The SDK's default
    // would add a checksum for an empty body to presigned PUT URLs.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
  const Bucket = config.bucket;

  return {
    presignPut(key, { contentType, contentLength, expiresInSeconds }) {
      return getSignedUrl(
        client,
        new PutObjectCommand({
          Bucket,
          Key: key,
          ContentType: contentType,
          ContentLength: contentLength,
        }),
        {
          expiresIn: expiresInSeconds,
          // Sign both headers: the browser must send exactly this type and
          // byte length, so an oversized or retyped upload is rejected by R2.
          signableHeaders: new Set(["content-type", "content-length"]),
        },
      );
    },

    presignGet(key, { expiresInSeconds }) {
      return getSignedUrl(client, new GetObjectCommand({ Bucket, Key: key }), {
        expiresIn: expiresInSeconds,
      });
    },

    async head(key) {
      try {
        const result = await client.send(
          new HeadObjectCommand({ Bucket, Key: key }),
        );
        return {
          size: result.ContentLength ?? 0,
          contentType: result.ContentType ?? null,
        };
      } catch (error) {
        if (isNotFound(error)) return null;
        throw error;
      }
    },

    async readRange(key, length) {
      try {
        const result = await client.send(
          new GetObjectCommand({
            Bucket,
            Key: key,
            Range: `bytes=0-${length - 1}`,
          }),
        );
        return result.Body
          ? await result.Body.transformToByteArray()
          : new Uint8Array();
      } catch (error) {
        if (isNotFound(error)) return null;
        throw error;
      }
    },

    async delete(key) {
      await client.send(new DeleteObjectCommand({ Bucket, Key: key }));
    },
  };
}

function isNotFound(error: unknown): boolean {
  return (
    error instanceof S3ServiceException &&
    (error.$metadata.httpStatusCode === 404 ||
      error.name === "NotFound" ||
      error.name === "NoSuchKey")
  );
}
