import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { open } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { KeyService } from '@lifebook/crypto';
import {
  appendOutboxEvent,
  schema,
  transitionEntry,
  withUser,
  type Transaction,
} from '@lifebook/db';
import type { EntryJobData } from '@lifebook/jobs';
import {
  mediaLimitsFor,
  type MediaKind,
  type MediaLimit,
  type UploadEntryType,
} from '@lifebook/shared';
import { storageKeys, type ObjectStore } from '@lifebook/storage';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { PermanentJobError, type JobError } from '../../runtime/job-errors';
import {
  EntryJobProcessor,
  type EntryJobContext,
  type ProcessorDeps,
} from '../../runtime/job-processor';
import { sniffContainer, SNIFF_BYTES, type Demuxer } from './container-sniffer';
import {
  canKeepVideo,
  convertPhoto,
  convertVideoLightly,
  extractThumbnail,
  transcodeAudio,
  transcodeVideo,
} from './ffmpeg';
import { DEFAULT_TOOLS, type MediaTools } from '../../media/media-tools';
import { withTempDir } from '../../media/temp-dir';
import { probeMedia } from './ffprobe';
import {
  assertDuration,
  transcodeWindowSeconds,
  validatePhoto,
  validateProbe,
} from './media-validation';
import { storeEncrypted, type StoredObject } from './store-encrypted';

const { diaries, entries, mediaAssets, uploads, users } = schema;

export interface MediaDeps {
  store: ObjectStore;
  keys: Pick<KeyService, 'getUserKeys'>;
  tools?: MediaTools;
  /** VIDEO_PROCESSING; `transcode` by default. */
  videoProcessing?: 'transcode' | 'light';
  /** Where working directories are made; each is removed when the job ends. */
  tempRoot?: string;
}

/** A processed file waiting to be stored. */
interface Output {
  kind: MediaKind;
  /** File name under `media/{user}/{entry}/`. */
  name: string;
  mime: string;
  file: string;
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
}

/** An output after it was encrypted and uploaded. */
interface StoredOutput extends StoredObject {
  id: string;
  storageKey: string;
  keyVersion: number;
  output: Output;
}

interface Source {
  type: UploadEntryType;
  aiEnabled: boolean;
  isDemo: boolean;
  original: { storageKey: string; sizeBytes: number };
}

/**
 * `process_media` (docs/SPEC.md Section 13.4): checks an uploaded recording, converts it for
 * playback and speech recognition, stores the results encrypted under `media/`, removes the raw
 * upload and moves the entry on to transcription. A photo (ENT-14) is drawn again as a clean JPEG
 * and is READY at once; its caption is then analysed and indexed like a text entry. Memory use stays flat: files are streamed
 * between storage, disk and ffmpeg. Safe to retry: each attempt starts from the raw upload and
 * only the final database step makes the results real.
 */
export class ProcessMediaProcessor extends EntryJobProcessor {
  readonly name = 'process_media';
  protected readonly pendingStatuses = ['UPLOADED', 'PROCESSING_MEDIA'] as const;
  protected override readonly failureCode = 'MEDIA_PROCESSING_FAILED';

  readonly #tools: MediaTools;
  readonly #tempRoot: string;

  constructor(
    deps: ProcessorDeps,
    private readonly media: MediaDeps,
  ) {
    super(deps);
    this.#tools = media.tools ?? DEFAULT_TOOLS;
    this.#tempRoot = media.tempRoot ?? tmpdir();
  }

  protected async processEntry(ctx: EntryJobContext): Promise<void> {
    if (ctx.status === 'UPLOADED') {
      await ctx.asUser((tx) => transitionEntry(tx, ctx.entryId, 'PROCESSING_MEDIA'));
    }
    const source = await ctx.asUser((tx) => this.#loadSource(tx, ctx.entryId));
    const log = this.deps.logger.child({ job: this.name, entryId: ctx.entryId });

    const written: string[] = [];
    try {
      const done = await withTempDir(this.#tempRoot, async (dir) => {
        const original = await this.#download(source.original.storageKey, join(dir, 'original'));
        const outputs = await this.#convert(dir, original.demuxer, source);
        const stored = await this.#store(ctx, outputs, written);
        return { sha256: original.sha256, stored };
      });

      const finished = await ctx.asUser((tx) => this.#finish(tx, ctx, source, done));
      if (!finished) {
        log.info('entry changed while processing; discarding the results');
        await this.#deleteObjects(written);
        return;
      }
      // Storage's lifecycle rule removes the raw upload if this fails.
      await this.media.store.deleteObject(source.original.storageKey).catch((err: unknown) => {
        log.warn({ err }, 'could not delete the raw upload');
      });
    } catch (error) {
      await this.#deleteObjects(written);
      throw error;
    }
  }

  /** A file that can never be processed is removed, along with its share of the user's quota. */
  protected override async onFinalFailure(data: EntryJobData, error: JobError): Promise<void> {
    await super.onFinalFailure(data, error);
    if (error.permanent) await this.#discardOriginal(data);
  }

  async #loadSource(tx: Transaction, entryId: string): Promise<Source> {
    const [entry] = await tx
      .select({ type: entries.type, aiEnabled: diaries.aiEnabled, isDemo: users.isDemo })
      .from(entries)
      .innerJoin(diaries, eq(diaries.id, entries.diaryId))
      .innerJoin(users, eq(users.id, entries.userId))
      .where(eq(entries.id, entryId));
    if (!entry || entry.type === 'text') {
      throw new PermanentJobError('MEDIA_INVALID', 'The entry has no file to process');
    }
    const [original] = await tx
      .select({ storageKey: mediaAssets.storageKey, sizeBytes: mediaAssets.sizeBytes })
      .from(mediaAssets)
      .where(
        and(
          eq(mediaAssets.entryId, entryId),
          eq(mediaAssets.kind, 'original_inbox'),
          isNull(mediaAssets.deletedAt),
        ),
      );
    if (!original) throw new PermanentJobError('UPLOAD_EXPIRED', 'The uploaded file is gone');
    return {
      type: entry.type,
      aiEnabled: entry.aiEnabled,
      isDemo: entry.isDemo,
      original,
    };
  }

  /** Streams the raw upload to disk, hashing it, and recognises its container. */
  async #download(storageKey: string, file: string) {
    const object = await this.media.store.getObject(storageKey);
    if (!object) throw new PermanentJobError('UPLOAD_EXPIRED', 'The uploaded file is gone');
    const hash = createHash('sha256');
    await pipeline(
      object.body,
      async function* (chunks: AsyncIterable<Buffer>) {
        for await (const chunk of chunks) {
          hash.update(chunk);
          yield chunk;
        }
      },
      createWriteStream(file, { mode: 0o600 }),
    );

    const handle = await open(file, 'r');
    const head = Buffer.alloc(SNIFF_BYTES);
    try {
      const { bytesRead } = await handle.read(head, 0, SNIFF_BYTES, 0);
      const demuxer = sniffContainer(head.subarray(0, bytesRead));
      if (!demuxer)
        throw new PermanentJobError('MEDIA_INVALID', 'This is not an audio, video or photo file');
      return { demuxer, sha256: hash.digest('hex') };
    } finally {
      await handle.close();
    }
  }

  async #convert(
    dir: string,
    demuxer: Demuxer,
    { type, isDemo }: Pick<Source, 'type' | 'isDemo'>,
  ): Promise<Output[]> {
    if (type === 'image') return [await this.#convertPhoto(dir, demuxer)];
    const limit: MediaLimit = mediaLimitsFor(type, { guest: isDemo });
    const input = {
      file: join(dir, 'original'),
      demuxer,
      windowSeconds: transcodeWindowSeconds(limit),
    };
    const sourceProbe = await probeMedia(this.#tools, input.file, demuxer);
    validateProbe(sourceProbe, type, limit);

    if (type === 'audio') {
      const file = join(dir, 'audio.webm');
      await transcodeAudio(this.#tools, input, file);
      const probe = await probeMedia(this.#tools, file, 'matroska');
      const durationSeconds = probe.durationSeconds ?? 0;
      assertDuration(durationSeconds, 'audio', limit);
      return [
        {
          kind: 'audio_normalized',
          name: 'audio.webm',
          mime: 'audio/webm',
          file,
          durationSeconds,
          width: null,
          height: null,
        },
      ];
    }

    const videoFile = join(dir, 'video.mp4');
    if (this.media.videoProcessing === 'light') {
      const keep = sourceProbe.video !== null && canKeepVideo(sourceProbe.video);
      await convertVideoLightly(this.#tools, input, keep, videoFile);
    } else {
      await transcodeVideo(this.#tools, input, videoFile);
    }
    const video = await probeMedia(this.#tools, videoFile, 'mov');
    const durationSeconds = video.durationSeconds ?? 0;
    assertDuration(durationSeconds, 'video', limit);
    const outputs: Output[] = [
      {
        kind: 'video_720p',
        name: 'video.mp4',
        mime: 'video/mp4',
        file: videoFile,
        durationSeconds,
        width: video.video?.width ?? null,
        height: video.video?.height ?? null,
      },
    ];

    if (sourceProbe.audio) {
      const file = join(dir, 'stt.webm');
      await transcodeAudio(this.#tools, input, file);
      const probe = await probeMedia(this.#tools, file, 'matroska');
      outputs.push({
        kind: 'audio_stt',
        name: 'stt.webm',
        mime: 'audio/webm',
        file,
        durationSeconds: probe.durationSeconds,
        width: null,
        height: null,
      });
    }

    const thumbnail = join(dir, 'thumb.jpg');
    await extractThumbnail(this.#tools, videoFile, Math.min(1, durationSeconds / 2), thumbnail);
    const picture = await probeMedia(this.#tools, thumbnail, 'image2');
    outputs.push({
      kind: 'thumbnail',
      name: 'thumb.jpg',
      mime: 'image/jpeg',
      file: thumbnail,
      durationSeconds: null,
      width: picture.video?.width ?? null,
      height: picture.video?.height ?? null,
    });
    return outputs;
  }

  async #convertPhoto(dir: string, demuxer: Demuxer): Promise<Output> {
    if (demuxer !== 'jpeg_pipe') throw new PermanentJobError('MEDIA_INVALID', 'Not a JPEG photo');
    const original = join(dir, 'original');
    validatePhoto(await probeMedia(this.#tools, original, demuxer));
    const file = join(dir, 'photo.jpg');
    await convertPhoto(this.#tools, original, file);
    const { video } = await probeMedia(this.#tools, file, 'jpeg_pipe');
    return {
      kind: 'photo',
      name: 'photo.jpg',
      mime: 'image/jpeg',
      file,
      durationSeconds: null,
      width: video?.width ?? null,
      height: video?.height ?? null,
    };
  }

  /** Encrypts and uploads every output. `written` collects keys so a failure can clean up. */
  async #store(
    ctx: EntryJobContext,
    outputs: Output[],
    written: string[],
  ): Promise<StoredOutput[]> {
    const keys = await this.media.keys.getUserKeys(ctx.userId);
    const stored: StoredOutput[] = [];
    for (const output of outputs) {
      const id = randomUUID();
      const storageKey = storageKeys.media(ctx.userId, ctx.entryId, output.name);
      written.push(storageKey);
      const object = await storeEncrypted(this.media.store, {
        key: keys.media,
        assetId: id,
        objectKey: storageKey,
        file: output.file,
      });
      stored.push({ id, storageKey, keyVersion: keys.dekVersion, output, ...object });
    }
    return stored;
  }

  /** The database step that makes the results real. False if the entry no longer needs them. */
  async #finish(
    tx: Transaction,
    ctx: EntryJobContext,
    source: Source,
    done: { sha256: string; stored: StoredOutput[] },
  ): Promise<boolean> {
    const [entry] = await tx
      .select({
        status: entries.status,
        deletedAt: entries.deletedAt,
        contentHash: entries.contentHash,
      })
      .from(entries)
      .where(eq(entries.id, ctx.entryId))
      .for('update');
    if (!entry || entry.deletedAt || entry.status !== 'PROCESSING_MEDIA') return false;

    await tx.insert(mediaAssets).values(
      done.stored.map((s) => ({
        id: s.id,
        entryId: ctx.entryId,
        userId: ctx.userId,
        kind: s.output.kind,
        storageKey: s.storageKey,
        mime: s.output.mime,
        sizeBytes: s.sizeBytes,
        durationSeconds: s.output.durationSeconds,
        width: s.output.width,
        height: s.output.height,
        encrypted: true,
        chunkSize: s.chunkSize,
        keyVersion: s.keyVersion,
      })),
    );
    await tx
      .delete(mediaAssets)
      .where(and(eq(mediaAssets.entryId, ctx.entryId), eq(mediaAssets.kind, 'original_inbox')));
    // The raw upload counted against the quota; the converted files replace it.
    const processedBytes = done.stored.reduce((sum, s) => sum + s.sizeBytes, 0);
    await tx
      .update(users)
      .set({
        storageUsedBytes: sql`GREATEST(0, ${users.storageUsedBytes} - ${source.original.sizeBytes} + ${processedBytes})`,
      })
      .where(eq(users.id, ctx.userId));
    // The client-declared hash is only a hint; this one was computed from the stored bytes.
    await tx
      .update(uploads)
      .set({ sha256: done.sha256 })
      .where(and(eq(uploads.entryId, ctx.entryId), eq(uploads.status, 'completed')));

    if (source.type === 'image') {
      await transitionEntry(tx, ctx.entryId, 'READY');
      if (entry.contentHash) {
        await appendOutboxEvent(tx, {
          type: 'entry.text_changed',
          entryId: ctx.entryId,
          userId: ctx.userId,
        });
      }
      return true;
    }

    const primary = done.stored.find((s) => s.output.kind !== 'thumbnail');
    await tx
      .update(entries)
      .set({ durationSeconds: Math.round(primary?.output.durationSeconds ?? 0) })
      .where(eq(entries.id, ctx.entryId));

    // Diaries with AI turned off skip speech recognition and are ready to play.
    await transitionEntry(tx, ctx.entryId, source.aiEnabled ? 'TRANSCRIBING' : 'READY');
    const speech = done.stored.find(
      (s) => s.output.kind !== 'thumbnail' && s.output.kind !== 'video_720p',
    );
    if (source.aiEnabled && speech) {
      await appendOutboxEvent(tx, {
        type: 'media.processed',
        entryId: ctx.entryId,
        userId: ctx.userId,
        assetId: speech.id,
      });
    }
    return true;
  }

  async #discardOriginal(data: EntryJobData): Promise<void> {
    const original = await withUser(this.deps.db, data.userId, async (tx) => {
      const [row] = await tx
        .delete(mediaAssets)
        .where(and(eq(mediaAssets.entryId, data.entryId), eq(mediaAssets.kind, 'original_inbox')))
        .returning({ storageKey: mediaAssets.storageKey, sizeBytes: mediaAssets.sizeBytes });
      if (row) {
        await tx
          .update(users)
          .set({ storageUsedBytes: sql`GREATEST(0, ${users.storageUsedBytes} - ${row.sizeBytes})` })
          .where(eq(users.id, data.userId));
      }
      return row;
    });
    if (original) await this.media.store.deleteObject(original.storageKey);
  }

  async #deleteObjects(keys: string[]): Promise<void> {
    await Promise.all(
      keys.map((key) =>
        this.media.store.deleteObject(key).catch((err: unknown) => {
          this.deps.logger.warn({ err }, 'could not delete a partly stored file');
        }),
      ),
    );
  }
}
