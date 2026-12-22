import {
  AiConsentRequiredError,
  AiOutputInvalidError,
  AiUnavailableError,
  type AiGateway,
  type CallContext,
} from '@lifebook/ai-gateway';
import {
  ENTRY_FIELDS,
  INSIGHT_FIELDS,
  TRANSCRIPT_FIELDS,
  UserCipher,
  type KeyService,
} from '@lifebook/crypto';
import {
  appendOutboxEvent,
  markDailySummariesStale,
  schema,
  transitionEntry,
  withUser,
  type Transaction,
} from '@lifebook/db';
import type { EntryJobData } from '@lifebook/jobs';
import {
  countWords,
  entryInsightSchema,
  tiptapToPlainText,
  type EntryInsight,
  type EntryStatus,
  type TiptapDoc,
} from '@lifebook/shared';
import { and, asc, between, eq, isNull, ne, or, sql } from 'drizzle-orm';
import { JobError, PermanentJobError } from '../../runtime/job-errors';
import {
  EntryJobProcessor,
  type EntryJobContext,
  type ProcessorDeps,
} from '../../runtime/job-processor';
import {
  BATCH_MAX_ENTRIES,
  BATCH_MAX_WORDS,
  estimateTokens,
  heuristicInsight,
  MAX_CALLS_PER_ENTRY,
  SINGLE_CALL_MAX_TOKENS,
  splitForCondensing,
  TINY_ENTRY_WORDS,
} from './analysis-text';
import { analyzeEntryPrompt, condensePartPrompt, templateHint } from './prompts';

const { diaries, entries, entryInsights, transcripts } = schema;

export interface AnalyzeDeps {
  keys: Pick<KeyService, 'getUserKeys'>;
  gateway: Pick<AiGateway, 'runDetailed'>;
  /** Cap on model calls for one long entry (condensing plus final analysis). */
  maxCallsPerEntry?: number;
}

/** An entry ready to analyse: its text and the fingerprint of that text. */
interface Source {
  entryId: string;
  /** Typed by the user (a text entry or a photo's caption) rather than spoken. */
  written: boolean;
  status: EntryStatus;
  diaryId: string;
  entryDate: string;
  template: string;
  text: string;
  sourceHash: string;
}

interface Analysis {
  insight: EntryInsight;
  promptVersion: string;
  model: string;
}

/**
 * `analyze_entry` (docs/SPEC.md Section 15): summary, events, mood, tags, people and places for an
 * entry, saved encrypted in `entry_insights`. Token rules: text already analysed is skipped (by
 * fingerprint); entries under 40 words get a local summary and no AI call; short text entries
 * from the same day share one call (up to 5); long transcripts are condensed in parts first, within
 * a cap on calls. Voice and video entries then move on to EMBEDDING; text entries stay READY.
 */
export class AnalyzeEntryProcessor extends EntryJobProcessor {
  readonly name = 'analyze_entry';
  protected readonly pendingStatuses = ['ANALYZING', 'READY'] as const;
  protected override readonly failureCode = 'ANALYSIS_FAILED';
  readonly #maxCalls: number;

  constructor(
    deps: ProcessorDeps,
    private readonly ai: AnalyzeDeps,
  ) {
    super(deps);
    this.#maxCalls = ai.maxCallsPerEntry ?? MAX_CALLS_PER_ENTRY;
  }

  protected async processEntry(ctx: EntryJobContext): Promise<void> {
    const cipher = new UserCipher(ctx.userId, await this.ai.keys.getUserKeys(ctx.userId));
    const loaded = await ctx.asUser((tx) => this.#load(tx, ctx.entryId, cipher));
    if (loaded === 'skip') return;
    if (loaded === 'nothing-to-analyse') {
      await ctx.asUser((tx) => this.#moveOn(tx, ctx.userId, ctx.entryId, true));
      return;
    }
    const source = loaded;

    let analyses: Map<string, Analysis>;
    try {
      analyses = await this.#analyse(ctx, source, cipher);
    } catch (error) {
      if (error instanceof AiConsentRequiredError) {
        // No cloud AI allowed and no local model: the entry stays usable without an insight.
        await ctx.asUser((tx) => this.#moveOn(tx, ctx.userId, ctx.entryId, true));
        return;
      }
      if (error instanceof AiOutputInvalidError) {
        throw new PermanentJobError('AI_OUTPUT_INVALID', 'The model reply was unusable', {
          cause: error,
        });
      }
      if (error instanceof AiUnavailableError) {
        throw new JobError('AI_UNAVAILABLE', 'No text model is available', false, { cause: error });
      }
      throw error;
    }

    await ctx.asUser(async (tx) => {
      for (const [entryId, analysis] of analyses) {
        const hash = entryId === source.entryId ? source.sourceHash : undefined;
        await this.#save(tx, ctx.userId, entryId, analysis, cipher, hash);
      }
      await this.#moveOn(tx, ctx.userId, ctx.entryId, false);
    });
  }

  /** Only a voice or video entry in ANALYZING can fail; a text entry stays READY. */
  protected override async onFinalFailure(data: EntryJobData, error: JobError): Promise<void> {
    const status = await withUser(this.deps.db, data.userId, async (tx) => {
      const [row] = await tx
        .select({ status: entries.status })
        .from(entries)
        .where(eq(entries.id, data.entryId));
      return row?.status;
    });
    if (status === 'ANALYZING') await super.onFinalFailure(data, error);
  }

  async #analyse(
    ctx: EntryJobContext,
    source: Source,
    cipher: UserCipher,
  ): Promise<Map<string, Analysis>> {
    const words = countWords(source.text);
    if (words < TINY_ENTRY_WORDS) {
      return new Map([
        [
          source.entryId,
          {
            insight: heuristicInsight(source.text),
            promptVersion: 'heuristic@v1',
            model: 'heuristic',
          },
        ],
      ]);
    }
    const call: CallContext = {
      userId: ctx.userId,
      diaryId: source.diaryId,
      // Media waits on this step; text analysis happens quietly in the background.
      lane: source.written ? 'background' : 'normal',
    };
    const hint = templateHint(source.template);

    const batch =
      source.written && words <= BATCH_MAX_WORDS
        ? await ctx.asUser((tx) => this.#batchSiblings(tx, source, cipher))
        : [];
    let text = source.text;
    if (batch.length === 0 && estimateTokens(text) > SINGLE_CALL_MAX_TOKENS) {
      text = await this.#condense(text, call);
    }

    const group = [{ entryId: source.entryId, text }, ...batch];
    const { output, model } = await this.ai.gateway.runDetailed(
      analyzeEntryPrompt,
      { hint, entries: group.map((e, i) => ({ ref: `e${String(i + 1)}`, text: e.text })) },
      call,
    );
    const byRef = new Map(output.results.map((r) => [r.ref, r]));
    const analyses = new Map<string, Analysis>();
    group.forEach((entry, i) => {
      const result = byRef.get(`e${String(i + 1)}`);
      if (!result) return;
      // Parsing again drops the `ref` used only to match results to entries.
      const insight = entryInsightSchema.parse(result);
      analyses.set(entry.entryId, {
        insight,
        promptVersion: `${analyzeEntryPrompt.id}@${analyzeEntryPrompt.version}`,
        model,
      });
    });
    // The entry this job is for must have its answer; batch companions may try again later.
    if (!analyses.has(source.entryId)) throw new AiOutputInvalidError(analyzeEntryPrompt.id);
    return analyses;
  }

  /** Map step: each part of a long text becomes short notes; the notes are analysed instead. */
  async #condense(text: string, call: CallContext): Promise<string> {
    const parts = splitForCondensing(text, this.#maxCalls);
    const notes: string[] = [];
    for (const [i, part] of parts.entries()) {
      const { output } = await this.ai.gateway.runDetailed(condensePartPrompt, part, call);
      const events = output.events.length > 0 ? `\nEvents: ${output.events.join('; ')}` : '';
      notes.push(`Part ${String(i + 1)}: ${output.summary}${events}`);
    }
    return `Notes from a long recording, in order:\n${notes.join('\n')}`;
  }

  async #load(
    tx: Transaction,
    entryId: string,
    cipher: UserCipher,
  ): Promise<Source | 'skip' | 'nothing-to-analyse'> {
    const [row] = await tx
      .select({
        entry: entries,
        template: diaries.template,
        aiEnabled: diaries.aiEnabled,
        locked: diaries.locked,
        insightHash: entryInsights.sourceHash,
        insightStale: entryInsights.stale,
      })
      .from(entries)
      .innerJoin(diaries, eq(diaries.id, entries.diaryId))
      .leftJoin(entryInsights, eq(entryInsights.entryId, entries.id))
      .where(eq(entries.id, entryId));
    if (!row || row.locked) return 'skip';
    const { entry } = row;

    const written = entry.type === 'text' || entry.type === 'image';
    let text: string;
    let sourceHash: string;
    if (written) {
      if (!entry.contentEnc || !entry.contentHash) return 'nothing-to-analyse';
      // Diaries with AI off get no insights (DIA-4), but their text is still indexed for search.
      if (!row.aiEnabled) return 'nothing-to-analyse';
      const content = cipher.decrypt(
        ENTRY_FIELDS.content,
        entry.id,
        entry.contentEnc,
        entry.keyVersion,
      );
      const title = cipher.decryptNullable(
        ENTRY_FIELDS.title,
        entry.id,
        entry.titleEnc,
        entry.keyVersion,
      );
      text = [title, tiptapToPlainText(JSON.parse(content) as TiptapDoc)]
        .filter(Boolean)
        .join('\n');
      sourceHash = entry.contentHash;
    } else {
      const [transcript] = await tx
        .select()
        .from(transcripts)
        .where(eq(transcripts.entryId, entry.id));
      if (!transcript) return 'nothing-to-analyse';
      text = cipher.decrypt(
        TRANSCRIPT_FIELDS.text,
        entry.id,
        transcript.textEnc,
        transcript.keyVersion,
      );
      sourceHash = cipher.fingerprint(text);
    }
    if (!text.trim()) return 'nothing-to-analyse';
    // Analyse once: the same text with a fresh insight is never sent again (Section 15.3, rule 1).
    if (row.insightHash === sourceHash && row.insightStale === false) return 'nothing-to-analyse';

    return {
      entryId: entry.id,
      written,
      status: entry.status,
      diaryId: entry.diaryId,
      entryDate: entry.entryDate,
      template: row.template,
      text,
      sourceHash,
    };
  }

  /**
   * Other short text entries of the same diary and day that still need analysis, to share this
   * call (Section 15.3, rule 5). Their own debounced jobs then find them up to date and skip.
   */
  async #batchSiblings(
    tx: Transaction,
    source: Source,
    cipher: UserCipher,
  ): Promise<{ entryId: string; text: string; sourceHash: string }[]> {
    const rows = await tx
      .select({ entry: entries })
      .from(entries)
      .leftJoin(entryInsights, eq(entryInsights.entryId, entries.id))
      .where(
        and(
          eq(entries.diaryId, source.diaryId),
          eq(entries.entryDate, source.entryDate),
          eq(entries.type, 'text'),
          eq(entries.status, 'READY'),
          isNull(entries.deletedAt),
          ne(entries.id, source.entryId),
          between(entries.wordCount, TINY_ENTRY_WORDS, BATCH_MAX_WORDS),
          or(
            isNull(entryInsights.entryId),
            eq(entryInsights.stale, true),
            sql`${entryInsights.sourceHash} IS DISTINCT FROM ${entries.contentHash}`,
          ),
        ),
      )
      .orderBy(asc(entries.recordedAt))
      .limit(BATCH_MAX_ENTRIES - 1);
    return rows.flatMap(({ entry }) => {
      if (!entry.contentEnc || !entry.contentHash) return [];
      const content = cipher.decrypt(
        ENTRY_FIELDS.content,
        entry.id,
        entry.contentEnc,
        entry.keyVersion,
      );
      const title = cipher.decryptNullable(
        ENTRY_FIELDS.title,
        entry.id,
        entry.titleEnc,
        entry.keyVersion,
      );
      const text = [title, tiptapToPlainText(JSON.parse(content) as TiptapDoc)]
        .filter(Boolean)
        .join('\n');
      return [{ entryId: entry.id, text, sourceHash: entry.contentHash }];
    });
  }

  /** Writes one insight (encrypted) and marks the day's summary stale. */
  async #save(
    tx: Transaction,
    userId: string,
    entryId: string,
    { insight, promptVersion, model }: Analysis,
    cipher: UserCipher,
    knownHash: string | undefined,
  ): Promise<void> {
    const [entry] = await tx
      .select({
        diaryId: entries.diaryId,
        entryDate: entries.entryDate,
        contentHash: entries.contentHash,
        deletedAt: entries.deletedAt,
      })
      .from(entries)
      .where(eq(entries.id, entryId))
      .for('update');
    if (!entry || entry.deletedAt) return;

    const values = {
      summaryEnc: cipher.encrypt(INSIGHT_FIELDS.summary, entryId, insight.summary),
      eventsEnc: cipher.encrypt(INSIGHT_FIELDS.events, entryId, JSON.stringify(insight.events)),
      entitiesEnc: cipher.encrypt(
        INSIGHT_FIELDS.entities,
        entryId,
        JSON.stringify(insight.entities),
      ),
      metricsEnc:
        insight.metrics === null
          ? null
          : cipher.encrypt(INSIGHT_FIELDS.metrics, entryId, JSON.stringify(insight.metrics)),
      tags: insight.tags,
      moodScore: insight.mood?.score ?? null,
      moodLabel: insight.mood?.label ?? null,
      promptVersion,
      model,
      sourceHash: knownHash ?? entry.contentHash,
      stale: false,
      keyVersion: cipher.keyVersion,
      updatedAt: new Date(),
    };
    await tx
      .insert(entryInsights)
      .values({ entryId, userId, ...values })
      .onConflictDoUpdate({ target: entryInsights.entryId, set: values });
    await tx.update(entries).set({ aiDeferredUntil: null }).where(eq(entries.id, entryId));
    await markDailySummariesStale(tx, [{ diaryId: entry.diaryId, date: entry.entryDate }]);
    await appendOutboxEvent(tx, { type: 'entry.analyzed', entryId, userId });
  }

  /**
   * Ends the analysis stage: a voice or video entry leaves ANALYZING for EMBEDDING, and, unless
   * `#save` already did, `entry.analyzed` queues search indexing (text entries included).
   */
  async #moveOn(
    tx: Transaction,
    userId: string,
    entryId: string,
    announce: boolean,
  ): Promise<void> {
    const [row] = await tx
      .select({ status: entries.status, deletedAt: entries.deletedAt })
      .from(entries)
      .where(eq(entries.id, entryId))
      .for('update');
    if (!row || row.deletedAt) return;
    if (row.status === 'ANALYZING') await transitionEntry(tx, entryId, 'EMBEDDING');
    if (announce) await appendOutboxEvent(tx, { type: 'entry.analyzed', entryId, userId });
  }
}
