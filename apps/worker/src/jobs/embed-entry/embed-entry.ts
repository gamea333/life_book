import { randomUUID } from 'node:crypto';
import { AiConsentRequiredError, AiUnavailableError, type AiGateway } from '@lifebook/ai-gateway';
import {
  CHUNK_FIELDS,
  ENTRY_FIELDS,
  INSIGHT_FIELDS,
  TRANSCRIPT_FIELDS,
  UserCipher,
  type KeyService,
} from '@lifebook/crypto';
import { schema, transitionEntry, withUser, type Transaction } from '@lifebook/db';
import type { EntryJobData } from '@lifebook/jobs';
import { tiptapToPlainText, transcriptSegmentSchema, type TiptapDoc } from '@lifebook/shared';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { JobError } from '../../runtime/job-errors';
import {
  EntryJobProcessor,
  type EntryJobContext,
  type ProcessorDeps,
} from '../../runtime/job-processor';
import { chunkText, chunkTranscript, type TextChunk } from './chunking';

const { chunks, diaries, entries, entryInsights, transcripts } = schema;

export interface EmbedDeps {
  keys: Pick<KeyService, 'getUserKeys'>;
  gateway: Pick<AiGateway, 'embed'>;
}

type ChunkSource = (typeof schema.chunkSource.enumValues)[number];

interface SourceChunk extends TextChunk {
  source: ChunkSource;
}

/** What to index for one entry, read and decrypted in one transaction. */
interface Indexable {
  diaryId: string;
  entryDate: string;
  chunks: SourceChunk[];
}

const segmentsSchema = z.array(transcriptSegmentSchema);

/**
 * `embed_entry`: indexes an entry for search (Section 16.1). Its text, transcript and AI summary
 * are cut into overlapping chunks, embedded and saved
 * with a full-text vector; the chunk text itself is stored encrypted. The entry's old chunks are
 * replaced in the same transaction, so a search never sees half an index. Voice and video entries
 * then become READY; text entries are already READY and stay so.
 */
export class EmbedEntryProcessor extends EntryJobProcessor {
  readonly name = 'embed_entry';
  protected readonly pendingStatuses = ['EMBEDDING', 'READY'] as const;
  protected override readonly failureCode = 'INDEXING_FAILED';

  constructor(
    deps: ProcessorDeps,
    private readonly search: EmbedDeps,
  ) {
    super(deps);
  }

  protected async processEntry(ctx: EntryJobContext): Promise<void> {
    const cipher = new UserCipher(ctx.userId, await this.search.keys.getUserKeys(ctx.userId));
    const indexable = await ctx.asUser((tx) => this.#load(tx, ctx.entryId, cipher));
    if (!indexable) return;

    let vectors: number[][] = [];
    if (indexable.chunks.length > 0) {
      try {
        ({ vectors } = await this.search.gateway.embed(
          indexable.chunks.map((c) => c.text),
          { userId: ctx.userId, diaryId: indexable.diaryId, lane: 'background' },
          'passage',
        ));
      } catch (error) {
        // Only with a cloud embedder: without consent the entry is indexed by its words alone.
        if (error instanceof AiConsentRequiredError) vectors = [];
        else if (error instanceof AiUnavailableError) {
          throw new JobError('AI_UNAVAILABLE', 'The embedding model is not available', false, {
            cause: error,
          });
        } else throw error;
      }
    }

    await ctx.asUser(async (tx) => {
      const [entry] = await tx
        .select({ status: entries.status, deletedAt: entries.deletedAt })
        .from(entries)
        .where(eq(entries.id, ctx.entryId))
        .for('update');
      if (!entry || entry.deletedAt) return;

      await tx.delete(chunks).where(eq(chunks.entryId, ctx.entryId));
      if (indexable.chunks.length > 0) {
        await tx.insert(chunks).values(
          indexable.chunks.map((chunk, ordinal) => {
            const id = randomUUID();
            return {
              id,
              userId: ctx.userId,
              entryId: ctx.entryId,
              diaryId: indexable.diaryId,
              entryDate: indexable.entryDate,
              source: chunk.source,
              ordinal,
              textEnc: cipher.encrypt(CHUNK_FIELDS.text, id, chunk.text),
              startSec: chunk.startSec,
              endSec: chunk.endSec,
              tsv: sql`to_tsvector('simple', ${chunk.text})`,
              embedding: vectors[ordinal] ?? null,
              keyVersion: cipher.keyVersion,
            };
          }),
        );
      }
      if (entry.status === 'EMBEDDING') await transitionEntry(tx, ctx.entryId, 'READY');
    });
  }

  /** Only a voice or video entry in EMBEDDING can fail; a text entry stays READY. */
  protected override async onFinalFailure(data: EntryJobData, error: JobError): Promise<void> {
    const status = await withUser(this.deps.db, data.userId, async (tx) => {
      const [row] = await tx
        .select({ status: entries.status })
        .from(entries)
        .where(eq(entries.id, data.entryId));
      return row?.status;
    });
    if (status === 'EMBEDDING') await super.onFinalFailure(data, error);
  }

  async #load(tx: Transaction, entryId: string, cipher: UserCipher): Promise<Indexable | null> {
    const [row] = await tx
      .select({
        entry: entries,
        locked: diaries.locked,
        summaryEnc: entryInsights.summaryEnc,
        insightModel: entryInsights.model,
        insightKeyVersion: entryInsights.keyVersion,
      })
      .from(entries)
      .innerJoin(diaries, eq(diaries.id, entries.diaryId))
      .leftJoin(entryInsights, eq(entryInsights.entryId, entries.id))
      .where(eq(entries.id, entryId));
    // Locked diaries hold client-side ciphertext only: the server cannot index them.
    if (!row || row.locked) return null;
    const { entry } = row;

    const found: SourceChunk[] = [];
    const add = (source: ChunkSource, list: TextChunk[]) => {
      for (const chunk of list) found.push({ ...chunk, source });
    };

    const own = (field: (typeof ENTRY_FIELDS)[keyof typeof ENTRY_FIELDS], value: Buffer | null) =>
      cipher.decryptNullable(field, entry.id, value, entry.keyVersion);
    const content = own(ENTRY_FIELDS.content, entry.contentEnc);
    const written = [
      own(ENTRY_FIELDS.title, entry.titleEnc),
      content === null ? null : tiptapToPlainText(JSON.parse(content) as TiptapDoc),
      own(ENTRY_FIELDS.note, entry.noteEnc),
    ]
      .filter((part): part is string => Boolean(part?.trim()))
      .join('\n');
    add('text', chunkText(written));

    if (entry.type === 'audio' || entry.type === 'video') {
      const [transcript] = await tx
        .select({ segmentsEnc: transcripts.segmentsEnc, keyVersion: transcripts.keyVersion })
        .from(transcripts)
        .where(eq(transcripts.entryId, entry.id));
      if (transcript) {
        const segments = segmentsSchema.parse(
          JSON.parse(
            cipher.decrypt(
              TRANSCRIPT_FIELDS.segments,
              entry.id,
              transcript.segmentsEnc,
              transcript.keyVersion,
            ),
          ),
        );
        add('transcript', chunkTranscript(segments));
      }
    }

    // A heuristic summary is the entry's own first sentence: indexing it again adds nothing.
    if (row.summaryEnc && row.insightModel !== 'heuristic') {
      const summary = cipher.decrypt(
        INSIGHT_FIELDS.summary,
        entry.id,
        row.summaryEnc,
        row.insightKeyVersion ?? entry.keyVersion,
      );
      add('summary', chunkText(summary));
    }

    return { diaryId: entry.diaryId, entryDate: entry.entryDate, chunks: found };
  }
}
