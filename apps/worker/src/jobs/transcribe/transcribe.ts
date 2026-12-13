import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import {
  AiConsentRequiredError,
  AiQuotaExceededError,
  AiUnavailableError,
  DeferredError,
  type AiGateway,
  type CallContext,
} from '@lifebook/ai-gateway';
import {
  createDecryptStream,
  TRANSCRIPT_FIELDS,
  UserCipher,
  type EncryptedField,
  type KeyService,
} from '@lifebook/crypto';
import { appendOutboxEvent, schema, transitionEntry, type Transaction } from '@lifebook/db';
import { transcriptSegmentSchema } from '@lifebook/shared';
import type { ObjectStore } from '@lifebook/storage';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { DEFAULT_TOOLS, type MediaTools } from '../../media/media-tools';
import { withTempDir } from '../../media/temp-dir';
import { JobError, PermanentJobError } from '../../runtime/job-errors';
import {
  EntryJobProcessor,
  type EntryJobContext,
  type ProcessorDeps,
} from '../../runtime/job-processor';
import { CHUNK_SECONDS, OVERLAP_SECONDS, planChunks, type AudioChunk } from './chunk-plan';
import { cutAudio, isSilent } from './audio-tools';
import {
  mergeChunkTranscripts,
  type ChunkTranscript,
  type MergedTranscript,
} from './merge-segments';

const { entries, mediaAssets, transcriptParts, transcripts } = schema;

const PART_RESULT: EncryptedField = {
  table: 'transcript_parts',
  column: 'result_enc',
  purpose: 'ai',
};

const partResultSchema = z.object({
  /** The chunk's start in the recording; the overlap split is measured from it. */
  start: z.number().nonnegative(),
  language: z.string().nullable(),
  segments: z.array(transcriptSegmentSchema),
});

export interface TranscribeDeps {
  store: ObjectStore;
  keys: Pick<KeyService, 'getUserKeys'>;
  gateway: Pick<AiGateway, 'transcribe'>;
  tools?: MediaTools;
  tempRoot?: string;
  chunkSeconds?: number;
  overlapSeconds?: number;
}

interface Source {
  type: 'audio' | 'video';
  diaryId: string;
  /** The speech copy made by process_media; null for a video without sound. */
  asset: { id: string; storageKey: string; durationSeconds: number | null } | null;
}

interface Part extends ChunkTranscript {
  ordinal: number;
  provider: string;
  model: string;
}

/**
 * `transcribe` (docs/SPEC.md Section 21, phase 1.9): turns an entry's speech copy into an
 * encrypted transcript with timestamps. Long recordings go to the AI Gateway in 10-minute chunks
 * that overlap by 2 seconds; each finished chunk is saved (encrypted) before the next starts, so
 * a retried or restarted job only transcribes what is left. Silent recordings never reach a
 * provider: the entry becomes READY with an empty transcript ("No speech detected").
 */
export class TranscribeProcessor extends EntryJobProcessor {
  readonly name = 'transcribe';
  protected readonly pendingStatuses = ['TRANSCRIBING'] as const;
  protected override readonly failureCode = 'TRANSCRIPTION_FAILED';
  readonly #tools: MediaTools;
  readonly #tempRoot: string;
  readonly #chunk: { chunkSeconds: number; overlapSeconds: number };

  constructor(
    deps: ProcessorDeps,
    private readonly ai: TranscribeDeps,
  ) {
    super(deps);
    this.#tools = ai.tools ?? DEFAULT_TOOLS;
    this.#tempRoot = ai.tempRoot ?? tmpdir();
    this.#chunk = {
      chunkSeconds: ai.chunkSeconds ?? CHUNK_SECONDS,
      overlapSeconds: ai.overlapSeconds ?? OVERLAP_SECONDS,
    };
  }

  protected async processEntry(ctx: EntryJobContext): Promise<void> {
    const source = await ctx.asUser((tx) => this.#loadSource(tx, ctx.entryId));
    // A video without a sound track has nothing to transcribe (scenario U12).
    if (!source.asset) {
      await ctx.asUser((tx) => this.#finish(tx, ctx, null, null));
      return;
    }
    const asset = source.asset;
    const cipher = new UserCipher(ctx.userId, await this.ai.keys.getUserKeys(ctx.userId));

    const outcome = await withTempDir(this.#tempRoot, async (dir) => {
      const audio = join(dir, 'speech.webm');
      await this.#download(asset, ctx.userId, audio);
      const done = await ctx.asUser((tx) => this.#loadParts(tx, ctx.entryId, asset.id, cipher));
      if (done.length === 0 && (await isSilent(this.#tools, audio))) return 'silent' as const;

      const duration = asset.durationSeconds;
      if (!duration || duration <= 0) {
        throw new PermanentJobError('MEDIA_INVALID', 'The speech copy has no length');
      }
      const chunks = planChunks(duration, this.#chunk);
      const parts = new Map(done.map((part) => [part.ordinal, part]));
      for (const chunk of chunks) {
        if (parts.has(chunk.ordinal)) continue;
        const file = chunks.length === 1 ? audio : join(dir, `chunk-${String(chunk.ordinal)}.webm`);
        if (file !== audio) await cutAudio(this.#tools, audio, chunk, file);
        const part = await this.#transcribeChunk(ctx, source, chunk, file);
        if (part === 'refused') return 'refused' as const;
        await ctx.asUser((tx) => this.#savePart(tx, ctx, asset.id, cipher, part));
        parts.set(chunk.ordinal, part);
      }
      const ordered = [...parts.values()].sort((a, b) => a.ordinal - b.ordinal);
      return { parts: ordered, merged: mergeChunkTranscripts(ordered, this.#chunk.overlapSeconds) };
    });

    if (outcome === 'refused') {
      // No consent for cloud AI and no local recogniser: the recording stays playable without text.
      await ctx.asUser((tx) => this.#finish(tx, ctx, null, null));
      return;
    }
    const transcript =
      outcome === 'silent'
        ? {
            merged: { language: null, text: '', segments: [] },
            servedBy: { provider: 'none', model: 'silence' },
          }
        : { merged: outcome.merged, servedBy: servedBy(outcome.parts) };
    await ctx.asUser((tx) => this.#finish(tx, ctx, cipher, transcript));
  }

  async #transcribeChunk(
    ctx: EntryJobContext,
    source: Source,
    chunk: AudioChunk,
    file: string,
  ): Promise<Part | 'refused'> {
    const call: CallContext = { userId: ctx.userId, diaryId: source.diaryId, lane: 'normal' };
    try {
      const result = await this.ai.gateway.transcribe(
        { data: await readFile(file), mimeType: 'audio/webm', durationSeconds: chunk.duration },
        {
          ...call,
          quota: {
            action: source.type === 'video' ? 'video_minutes' : 'audio_minutes',
            amount: Math.max(1, Math.ceil(chunk.duration / 60)),
          },
        },
      );
      const segments =
        result.segments && result.segments.length > 0
          ? result.segments.map((s) => ({
              start: round(chunk.start + s.start),
              end: round(chunk.start + Math.min(s.end, chunk.duration)),
              text: s.text,
            }))
          : [{ start: chunk.start, end: round(chunk.start + chunk.duration), text: result.text }];
      return {
        ordinal: chunk.ordinal,
        start: chunk.start,
        language: result.language ?? null,
        segments,
        provider: result.provider,
        model: result.model,
      };
    } catch (error) {
      if (error instanceof AiConsentRequiredError) return 'refused';
      // The user's daily media minutes are spent: carry on after the reset.
      if (error instanceof AiQuotaExceededError) {
        throw new DeferredError(error.resetsAt, 'daily media minutes used up');
      }
      if (error instanceof AiUnavailableError) {
        throw new JobError('AI_UNAVAILABLE', 'No speech recogniser is available', false, {
          cause: error,
        });
      }
      throw error;
    }
  }

  async #loadSource(tx: Transaction, entryId: string): Promise<Source> {
    const [entry] = await tx
      .select({ type: entries.type, diaryId: entries.diaryId })
      .from(entries)
      .where(eq(entries.id, entryId));
    if (entry?.type !== 'audio' && entry?.type !== 'video') {
      throw new PermanentJobError('MEDIA_INVALID', 'The entry is not a voice or video entry');
    }
    const kind = entry.type === 'audio' ? 'audio_normalized' : 'audio_stt';
    const [asset] = await tx
      .select({
        id: mediaAssets.id,
        storageKey: mediaAssets.storageKey,
        durationSeconds: mediaAssets.durationSeconds,
      })
      .from(mediaAssets)
      .where(
        and(
          eq(mediaAssets.entryId, entryId),
          eq(mediaAssets.kind, kind),
          isNull(mediaAssets.deletedAt),
        ),
      );
    if (!asset && entry.type === 'audio') {
      throw new PermanentJobError('MEDIA_MISSING', 'The processed audio is missing');
    }
    return { type: entry.type, diaryId: entry.diaryId, asset: asset ?? null };
  }

  async #download(
    asset: NonNullable<Source['asset']>,
    userId: string,
    file: string,
  ): Promise<void> {
    const object = await this.ai.store.getObject(asset.storageKey);
    if (!object) throw new PermanentJobError('MEDIA_MISSING', 'The processed audio is missing');
    const keys = await this.ai.keys.getUserKeys(userId);
    await pipeline(
      object.body,
      createDecryptStream({ key: keys.media, assetId: asset.id }),
      createWriteStream(file, { mode: 0o600 }),
    );
  }

  async #loadParts(
    tx: Transaction,
    entryId: string,
    assetId: string,
    cipher: UserCipher,
  ): Promise<Part[]> {
    const rows = await tx
      .select()
      .from(transcriptParts)
      .where(and(eq(transcriptParts.entryId, entryId), eq(transcriptParts.assetId, assetId)));
    return rows.map((row) => {
      const result = partResultSchema.parse(
        JSON.parse(cipher.decrypt(PART_RESULT, row.id, row.resultEnc, row.keyVersion)),
      );
      return {
        ordinal: row.ordinal,
        start: result.start,
        language: result.language,
        segments: result.segments,
        provider: row.provider,
        model: row.model,
      };
    });
  }

  async #savePart(
    tx: Transaction,
    ctx: EntryJobContext,
    assetId: string,
    cipher: UserCipher,
    part: Part,
  ): Promise<void> {
    const id = randomUUID();
    await tx
      .insert(transcriptParts)
      .values({
        id,
        entryId: ctx.entryId,
        userId: ctx.userId,
        assetId,
        ordinal: part.ordinal,
        resultEnc: cipher.encrypt(
          PART_RESULT,
          id,
          JSON.stringify({ start: part.start, language: part.language, segments: part.segments }),
        ),
        provider: part.provider,
        model: part.model,
        keyVersion: cipher.keyVersion,
      })
      .onConflictDoNothing();
  }

  /**
   * Saves the transcript and moves the entry on, in one transaction: to ANALYZING when there was
   * speech, to READY when there was none (or no transcript could be made). Skips quietly if the
   * entry moved on or was deleted meanwhile.
   */
  async #finish(
    tx: Transaction,
    ctx: EntryJobContext,
    cipher: UserCipher | null,
    transcript: { merged: MergedTranscript; servedBy: { provider: string; model: string } } | null,
  ): Promise<void> {
    const [entry] = await tx
      .select({ status: entries.status, deletedAt: entries.deletedAt })
      .from(entries)
      .where(eq(entries.id, ctx.entryId))
      .for('update');
    if (!entry || entry.deletedAt || entry.status !== 'TRANSCRIBING') return;

    if (cipher && transcript) {
      const { merged, servedBy: by } = transcript;
      const values = {
        language: merged.language,
        textEnc: cipher.encrypt(TRANSCRIPT_FIELDS.text, ctx.entryId, merged.text),
        segmentsEnc: cipher.encrypt(
          TRANSCRIPT_FIELDS.segments,
          ctx.entryId,
          JSON.stringify(merged.segments),
        ),
        provider: by.provider,
        model: by.model,
        editedByUser: false,
        keyVersion: cipher.keyVersion,
      };
      await tx
        .insert(transcripts)
        .values({ entryId: ctx.entryId, userId: ctx.userId, ...values })
        .onConflictDoUpdate({ target: transcripts.entryId, set: values });
    }
    await tx.delete(transcriptParts).where(eq(transcriptParts.entryId, ctx.entryId));

    const hasSpeech = transcript !== null && transcript.merged.text.length > 0;
    await transitionEntry(tx, ctx.entryId, hasSpeech ? 'ANALYZING' : 'READY');
    if (hasSpeech) {
      await appendOutboxEvent(tx, {
        type: 'entry.transcribed',
        entryId: ctx.entryId,
        userId: ctx.userId,
      });
    }
  }
}

const round = (seconds: number) => Math.round(seconds * 1000) / 1000;

/** `groq_stt` or, when chunks fell back to other providers, `groq_stt+local_stt`. */
function servedBy(parts: Part[]): { provider: string; model: string } {
  const unique = (values: string[]) => [...new Set(values)].join('+');
  return {
    provider: unique(parts.map((p) => p.provider)),
    model: unique(parts.map((p) => p.model)),
  };
}
