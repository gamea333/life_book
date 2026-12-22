import {
  AiConsentRequiredError,
  AiOutputInvalidError,
  AiUnavailableError,
  type AiGateway,
  type CallContext,
} from '@lifebook/ai-gateway';
import { SUMMARY_FIELDS, UserCipher, type KeyService } from '@lifebook/crypto';
import {
  appendOutboxEvent,
  recordSyncChange,
  schema,
  withUser,
  type Transaction,
} from '@lifebook/db';
import { summaryJobDataSchema, type SummaryJobData, type SummaryJobName } from '@lifebook/jobs';
import type { SummaryContent, SummaryPeriod } from '@lifebook/shared';
import { and, eq, isNull } from 'drizzle-orm';
import { JobError, PermanentJobError } from '../../runtime/job-errors';
import { JobProcessor, type JobOutcome, type ProcessorDeps } from '../../runtime/job-processor';

const { diaries, summaries } = schema;

export interface RollupDeps {
  keys: Pick<KeyService, 'getUserKeys'>;
  gateway: Pick<AiGateway, 'runDetailed'>;
}

/** What a summary is built from, loaded under the user's RLS scope. */
export interface RollupSource<I> {
  input: I;
  /** Entries the summary covers (for citations and staleness). */
  sourceEntryIds: string[];
}

export interface BuiltSummary {
  content: SummaryContent;
  promptVersion: string;
  model: string;
}

/** The summary row as the job found it: saving checks nothing changed in between. */
interface Claim {
  id: string;
  updatedAt: Date;
}

/**
 * Base for `daily_rollup` and `weekly_rollup` (docs/SPEC.md Section 9.5). Idempotent: a fresh
 * summary is never rebuilt. The row is created (stale) before the model call, so an entry change
 * during the call marks it stale again and the result is saved but stays stale. Runs on the
 * background lane; when every provider is out of budget the gateway defers the job to the next
 * reset instead of failing it.
 */
export abstract class SummaryJobProcessor<I> extends JobProcessor<SummaryJobData> {
  abstract override readonly name: SummaryJobName;
  protected readonly schema = summaryJobDataSchema;
  protected abstract readonly period: SummaryPeriod;

  constructor(
    deps: ProcessorDeps,
    protected readonly ai: RollupDeps,
  ) {
    super(deps);
  }

  protected abstract periodEnd(periodStart: string): string;

  /** Null when there is nothing to summarise yet. */
  protected abstract load(
    tx: Transaction,
    cipher: UserCipher,
    data: SummaryJobData,
  ): Promise<RollupSource<I> | null>;

  protected abstract build(input: I, call: CallContext): Promise<BuiltSummary>;

  protected override entityId(data: SummaryJobData): string {
    return data.diaryId;
  }

  protected async handle(data: SummaryJobData): Promise<JobOutcome> {
    const asUser = <T>(fn: (tx: Transaction) => Promise<T>) =>
      withUser(this.deps.db, data.userId, fn);
    const claim = await asUser((tx) => this.#claim(tx, data));
    if (!claim) return 'skipped';

    const cipher = new UserCipher(data.userId, await this.ai.keys.getUserKeys(data.userId));
    const source = await asUser((tx) => this.load(tx, cipher, data));
    if (!source) return 'skipped';

    let built: BuiltSummary;
    try {
      built = await this.build(source.input, {
        userId: data.userId,
        diaryId: data.diaryId,
        lane: 'background',
      });
    } catch (error) {
      // No cloud AI allowed and no local model: the diary simply has no summaries.
      if (error instanceof AiConsentRequiredError) return 'skipped';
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

    await asUser((tx) => this.#save(tx, cipher, data, claim, source, built));
    return 'completed';
  }

  /** Makes sure the row exists; null when the summary is fresh or the diary allows no AI. */
  async #claim(tx: Transaction, data: SummaryJobData): Promise<Claim | null> {
    const [diary] = await tx
      .select({ id: diaries.id })
      .from(diaries)
      .where(
        and(
          eq(diaries.id, data.diaryId),
          isNull(diaries.deletedAt),
          eq(diaries.aiEnabled, true),
          eq(diaries.locked, false),
        ),
      );
    if (!diary) return null;
    await tx
      .insert(summaries)
      .values({
        userId: data.userId,
        diaryId: data.diaryId,
        period: this.period,
        periodStart: data.periodStart,
        periodEnd: this.periodEnd(data.periodStart),
        stale: true,
      })
      .onConflictDoNothing();
    const [row] = await tx
      .select({
        id: summaries.id,
        stale: summaries.stale,
        hasContent: summaries.contentEnc,
        updatedAt: summaries.updatedAt,
      })
      .from(summaries)
      .where(this.#rowFilter(data));
    if (!row || (!row.stale && row.hasContent)) return null;
    return { id: row.id, updatedAt: row.updatedAt };
  }

  async #save(
    tx: Transaction,
    cipher: UserCipher,
    data: SummaryJobData,
    claim: Claim,
    source: RollupSource<I>,
    built: BuiltSummary,
  ): Promise<void> {
    const [row] = await tx
      .select({ id: summaries.id, updatedAt: summaries.updatedAt })
      .from(summaries)
      .where(this.#rowFilter(data))
      .for('update');
    if (row?.id !== claim.id) return;
    // Marked stale again while the model was working: keep the result, rebuild at night.
    const changed = row.updatedAt.getTime() !== claim.updatedAt.getTime();
    await tx
      .update(summaries)
      .set({
        contentEnc: cipher.encrypt(SUMMARY_FIELDS.content, row.id, JSON.stringify(built.content)),
        sourceEntryIds: source.sourceEntryIds,
        stale: changed,
        promptVersion: built.promptVersion,
        model: built.model,
        keyVersion: cipher.keyVersion,
        generatedAt: new Date(),
      })
      .where(eq(summaries.id, row.id));
    await recordSyncChange(tx, data.userId, 'summary', row.id, 'upsert');
    await appendOutboxEvent(tx, {
      type: 'summary.ready',
      userId: data.userId,
      diaryId: data.diaryId,
      period: this.period,
      periodStart: data.periodStart,
    });
  }

  #rowFilter(data: SummaryJobData) {
    return and(
      eq(summaries.diaryId, data.diaryId),
      eq(summaries.period, this.period),
      eq(summaries.periodStart, data.periodStart),
    );
  }
}
