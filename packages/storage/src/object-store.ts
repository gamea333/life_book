import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  ListPartsCommand,
  S3Client,
  S3ServiceException,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { Readable } from 'node:stream';
import type { StorageConfig } from './storage-config';

export interface UploadedPart {
  partNumber: number;
  sizeBytes: number;
  etag: string;
}

const isS3Error = (error: unknown, ...names: string[]) =>
  error instanceof S3ServiceException &&
  (names.includes(error.name) || names.includes(String(error.$metadata.httpStatusCode)));

function s3Client(config: StorageConfig, endpoint: string): S3Client {
  return new S3Client({
    endpoint,
    region: config.S3_REGION,
    forcePathStyle: config.S3_FORCE_PATH_STYLE,
    credentials: {
      accessKeyId: config.S3_ACCESS_KEY_ID,
      secretAccessKey: config.S3_SECRET_ACCESS_KEY,
    },
    // The SDK would otherwise sign a checksum of an empty body into presigned part URLs, which
    // makes every browser upload fail; R2 does not need request checksums either.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
}

/** The object storage operations Lifebook uses, over one bucket. */
export class ObjectStore {
  readonly bucket: string;
  readonly client: S3Client;
  readonly #presigner: S3Client;

  constructor(config: StorageConfig) {
    this.bucket = config.S3_BUCKET;
    this.client = s3Client(config, config.S3_ENDPOINT);
    this.#presigner = config.S3_PUBLIC_ENDPOINT
      ? s3Client(config, config.S3_PUBLIC_ENDPOINT)
      : this.client;
  }

  async createMultipartUpload(key: string, contentType: string): Promise<string> {
    const { UploadId } = await this.client.send(
      new CreateMultipartUploadCommand({ Bucket: this.bucket, Key: key, ContentType: contentType }),
    );
    if (!UploadId) throw new Error('Storage did not return an upload id');
    return UploadId;
  }

  /** A URL the client PUTs one part's bytes to, without credentials. */
  presignUploadPart(
    key: string,
    uploadId: string,
    partNumber: number,
    expiresInSeconds: number,
  ): Promise<string> {
    return getSignedUrl(
      this.#presigner,
      new UploadPartCommand({
        Bucket: this.bucket,
        Key: key,
        UploadId: uploadId,
        PartNumber: partNumber,
      }),
      { expiresIn: expiresInSeconds },
    );
  }

  /** Parts stored so far, by part number; null if the multipart upload no longer exists. */
  async listParts(key: string, uploadId: string): Promise<UploadedPart[] | null> {
    const parts: UploadedPart[] = [];
    let marker: string | undefined;
    try {
      for (;;) {
        const page = await this.client.send(
          new ListPartsCommand({
            Bucket: this.bucket,
            Key: key,
            UploadId: uploadId,
            PartNumberMarker: marker,
          }),
        );
        for (const part of page.Parts ?? []) {
          if (part.PartNumber && part.ETag) {
            parts.push({ partNumber: part.PartNumber, sizeBytes: part.Size ?? 0, etag: part.ETag });
          }
        }
        if (!page.IsTruncated) break;
        marker = page.NextPartNumberMarker;
      }
    } catch (error) {
      if (isS3Error(error, 'NoSuchUpload', '404')) return null;
      throw error;
    }
    return parts.sort((a, b) => a.partNumber - b.partNumber);
  }

  async completeMultipartUpload(
    key: string,
    uploadId: string,
    parts: Pick<UploadedPart, 'partNumber' | 'etag'>[],
  ): Promise<void> {
    await this.client.send(
      new CompleteMultipartUploadCommand({
        Bucket: this.bucket,
        Key: key,
        UploadId: uploadId,
        MultipartUpload: {
          Parts: parts.map((p) => ({ PartNumber: p.partNumber, ETag: p.etag })),
        },
      }),
    );
  }

  /** Discards a multipart upload and its parts. Idempotent. */
  async abortMultipartUpload(key: string, uploadId: string): Promise<void> {
    try {
      await this.client.send(
        new AbortMultipartUploadCommand({ Bucket: this.bucket, Key: key, UploadId: uploadId }),
      );
    } catch (error) {
      if (!isS3Error(error, 'NoSuchUpload', '404')) throw error;
    }
  }

  /** Size of an object in bytes, or null if it does not exist. */
  async objectSize(key: string): Promise<number | null> {
    try {
      const head = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return head.ContentLength ?? 0;
    } catch (error) {
      if (isS3Error(error, 'NotFound', 'NoSuchKey', '404')) return null;
      throw error;
    }
  }

  /** An object's bytes as a stream, with its size; null if it does not exist. */
  async getObject(key: string): Promise<{ body: Readable; sizeBytes: number } | null> {
    try {
      const { Body, ContentLength } = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      if (!Body) throw new Error('Storage returned an empty body');
      return { body: Body as Readable, sizeBytes: ContentLength ?? 0 };
    } catch (error) {
      if (isS3Error(error, 'NoSuchKey', 'NotFound', '404')) return null;
      throw error;
    }
  }

  /** Bytes `start` to `end` (inclusive) of an object; null if it does not exist. */
  async getObjectRange(key: string, start: number, end: number): Promise<Buffer | null> {
    try {
      const { Body } = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key, Range: `bytes=${start}-${end}` }),
      );
      if (!Body) throw new Error('Storage returned an empty body');
      return Buffer.from(await Body.transformToByteArray());
    } catch (error) {
      if (isS3Error(error, 'NoSuchKey', 'NotFound', '404')) return null;
      throw error;
    }
  }

  /**
   * Stores a stream of any length with a multipart upload that holds at most two 8 MB parts in
   * memory. A failed upload leaves no object behind.
   */
  async putStream(key: string, body: Readable, contentType: string): Promise<void> {
    await new Upload({
      client: this.client,
      params: { Bucket: this.bucket, Key: key, Body: body, ContentType: contentType },
      partSize: 8 * 1024 * 1024,
      queueSize: 2,
      leavePartsOnError: false,
    }).done();
  }

  /** Idempotent. */
  async deleteObject(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  /** Keys of every object under `prefix`, page by page. */
  async *listKeys(prefix: string): AsyncGenerator<string> {
    let token: string | undefined;
    do {
      const page = await this.client.send(
        new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, ContinuationToken: token }),
      );
      for (const object of page.Contents ?? []) if (object.Key) yield object.Key;
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
  }

  /** Deletes every object under `prefix`. Idempotent; returns how many were deleted. */
  async deletePrefix(prefix: string): Promise<number> {
    if (!prefix.endsWith('/')) throw new Error('A prefix to delete must end with /');
    let deleted = 0;
    // Collected first: deleting while listing can skip keys on some stores.
    const keys: string[] = [];
    for await (const key of this.listKeys(prefix)) keys.push(key);
    for (const key of keys) {
      await this.deleteObject(key);
      deleted++;
    }
    return deleted;
  }

  /** Readiness: the bucket exists and the credentials work. */
  async ping(): Promise<void> {
    await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
  }

  close(): void {
    this.client.destroy();
    if (this.#presigner !== this.client) this.#presigner.destroy();
  }
}
