import { schema, transitionEntry, withUser, type Database, type Transaction } from '@lifebook/db';
import {
  accountJobDataSchema,
  entryJobDataSchema,
  type AccountJobData,
  type AccountJobName,
  systemJobDataSchema,
  type EntryJobData,
  type EntryJobName,
  type JobName,
  type SystemJobData,
  type SystemJobName,
} from '@lifebook/jobs';
import { DeferredError } from '@lifebook/ai-gateway';
import type { Logger } from '@lifebook/observability';
import type { EntryStatus } from '@lifebook/shared';
import { propagation, ROOT_CONTEXT, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import { DelayedError, UnrecoverableError, type Job } from 'bullmq';
import { eq } from 'drizzle-orm';
import type { z } from 'zod';
import { toJobError, type JobError } from './job-errors';

const { entries, jobsLog } = schema;
const tracer = trace.getTracer('lifebook-worker');

export interface ProcessorDeps {
  db: Database;
  logger: Logger;
}

/** `skipped`: the idempotency guard found nothing left to do. */
export type JobOutcome = 'completed' | 'skipped';
type JobLogStatus = JobOutcome | 'retrying' | 'failed' | 'deferred';

/**
 * Base for every job processor: validates the payload, continues the producer's trace, records
 * each attempt in jobs_log (the job metrics), turns errors into coded JobErrors, and calls
 * onFinalFailure once when retries are exhausted. Permanent errors skip the remaining retries.
 */
export abstract class JobProcessor<D extends { traceparent?: string | undefined }> {
  abstract readonly name: JobName;
  protected abstract readonly schema: z.ZodType<D>;

  constructor(protected readonly deps: ProcessorDeps) {}

  protected abstract handle(data: D, job: Job): Promise<JobOutcome>;

  /** Runs once, after the last attempt failed. The job then stays in the failed set (DLQ). */
  protected onFinalFailure(_data: D, _error: JobError): Promise<void> {
    return Promise.resolve();
  }

  /** Runs when the AI Gateway defers the job until `retryAt`. */
  protected onDeferred(_data: D, _retryAt: Date): Promise<void> {
    return Promise.resolve();
  }

  protected entityId(_data: D): string | null {
    return null;
  }

  /**
   * `token` is BullMQ's lock token; it lets a job that the AI Gateway deferred (budget spent,
   * provider down) go back to the delayed set until the gateway says capacity returns, without
   * using up one of its retry attempts.
   */
  async run(job: Job, token?: string): Promise<JobOutcome> {
    const attempt = job.attemptsMade + 1;
    const raw = job.data as { traceparent?: unknown } | undefined;
    const parent = propagation.extract(ROOT_CONTEXT, {
      ...(typeof raw?.traceparent === 'string' && { traceparent: raw.traceparent }),
    });
    const log = this.deps.logger.child({ job: this.name, jobId: job.id, attempt });

    return tracer.startActiveSpan(
      `job ${this.name}`,
      { kind: SpanKind.CONSUMER, attributes: { 'job.name': this.name, 'job.attempt': attempt } },
      parent,
      async (span) => {
        const started = performance.now();
        let data: D | undefined;
        try {
          data = this.schema.parse(job.data);
          const outcome = await this.handle(data, job);
          const durationMs = Math.round(performance.now() - started);
          await this.record(data, outcome, attempt, durationMs, null);
          log.info({ outcome, durationMs }, 'job done');
          return outcome;
        } catch (err) {
          if (err instanceof DeferredError && token !== undefined) {
            const durationMs = Math.round(performance.now() - started);
            await this.record(data, 'deferred', attempt, durationMs, 'AI_DEFERRED');
            log.info({ retryAt: err.retryAt.toISOString(), reason: err.reason }, 'job deferred');
            if (data) {
              await this.onDeferred(data, err.retryAt).catch((hookError: unknown) => {
                log.warn({ err: hookError }, 'could not record the deferral');
              });
            }
            await job.moveToDelayed(err.retryAt.getTime(), token);
            throw new DelayedError();
          }
          const error = toJobError(err);
          const final = error.permanent || attempt >= (job.opts.attempts ?? 1);
          const durationMs = Math.round(performance.now() - started);
          span.setStatus({ code: SpanStatusCode.ERROR, message: error.code });
          await this.record(data, final ? 'failed' : 'retrying', attempt, durationMs, error.code);
          log.warn(
            { code: error.code, final, durationMs, err: error.cause ?? error },
            final ? 'job failed' : 'job attempt failed; will retry',
          );
          if (final && data) {
            try {
              await this.onFinalFailure(data, error);
            } catch (hookError) {
              log.error({ err: hookError }, 'job failure handling failed');
            }
          }
          throw error.permanent ? new UnrecoverableError(error.code) : error;
        } finally {
          span.end();
        }
      },
    );
  }

  private async record(
    data: D | undefined,
    status: JobLogStatus,
    attempt: number,
    durationMs: number,
    errorCode: string | null,
  ): Promise<void> {
    try {
      await this.deps.db.insert(jobsLog).values({
        jobName: this.name,
        entityId: data ? this.entityId(data) : null,
        status,
        attempt,
        durationMs,
        errorCode,
      });
    } catch (err) {
      this.deps.logger.warn({ err, job: this.name }, 'could not write jobs_log');
    }
  }
}

export interface EntryJobContext extends EntryJobData {
  /** The entry's status when the job started. */
  status: EntryStatus;
  job: Job;
  /** Runs `fn` in a transaction scoped to the entry's owner (withUser and RLS). */
  asUser: <T>(fn: (tx: Transaction) => Promise<T>) => Promise<T>;
}

/**
 * Base for jobs that advance one entry through the pipeline. The idempotency guard runs first:
 * unless the entry is in one of `pendingStatuses` (it was deleted, already moved on, or failed),
 * the job exits as `skipped`, so a duplicate job never repeats the effect. When the last attempt
 * fails, the entry moves to FAILED with the error's code.
 */
export abstract class EntryJobProcessor extends JobProcessor<EntryJobData> {
  abstract override readonly name: EntryJobName;
  protected readonly schema = entryJobDataSchema;
  /** Statuses in which this job still has work to do. */
  protected abstract readonly pendingStatuses: readonly EntryStatus[];
  /** The entry's failure code for unexpected errors; coded errors keep their own code. */
  protected readonly failureCode: string = 'PROCESSING_FAILED';

  protected abstract processEntry(ctx: EntryJobContext): Promise<void>;

  protected override entityId(data: EntryJobData): string {
    return data.entryId;
  }

  protected async handle(data: EntryJobData, job: Job): Promise<JobOutcome> {
    const asUser = <T>(fn: (tx: Transaction) => Promise<T>) =>
      withUser(this.deps.db, data.userId, fn);
    const status = await asUser((tx) => this.pendingStatus(tx, data.entryId));
    if (!status) return 'skipped';
    await this.processEntry({ ...data, status, job, asUser });
    return 'completed';
  }

  /** Marks the entry as waiting for AI capacity, so the reaper leaves it alone until then. */
  protected override async onDeferred(data: EntryJobData, retryAt: Date): Promise<void> {
    await withUser(this.deps.db, data.userId, (tx) =>
      tx.update(entries).set({ aiDeferredUntil: retryAt }).where(eq(entries.id, data.entryId)),
    );
  }

  protected override async onFinalFailure(data: EntryJobData, error: JobError): Promise<void> {
    await withUser(this.deps.db, data.userId, async (tx) => {
      // Locks the row: a concurrent step cannot move the entry between this check and FAILED.
      const status = await this.pendingStatus(tx, data.entryId, true);
      if (!status) return;
      await transitionEntry(tx, data.entryId, 'FAILED', {
        failureCode: error.code === 'INTERNAL' ? this.failureCode : error.code,
      });
    });
  }

  private async pendingStatus(
    tx: Transaction,
    entryId: string,
    lock = false,
  ): Promise<EntryStatus | null> {
    const query = tx
      .select({ status: entries.status, deletedAt: entries.deletedAt })
      .from(entries)
      .where(eq(entries.id, entryId));
    const [entry] = lock ? await query.for('update') : await query;
    if (!entry || entry.deletedAt || !this.pendingStatuses.includes(entry.status)) return null;
    return entry.status;
  }
}

/** Base for scheduled jobs that sweep across users (purge, expiry, reaper). */
export abstract class SystemJobProcessor extends JobProcessor<SystemJobData> {
  abstract override readonly name: SystemJobName;
  protected readonly schema = systemJobDataSchema;

  protected abstract sweep(): Promise<Record<string, number>>;

  protected async handle(): Promise<JobOutcome> {
    const result = await this.sweep();
    this.deps.logger.info({ job: this.name, ...result }, 'sweep finished');
    return 'completed';
  }
}

/** Base for jobs that act on one whole account (export, deletion). */
export abstract class AccountJobProcessor extends JobProcessor<AccountJobData> {
  abstract override readonly name: AccountJobName;
  protected readonly schema = accountJobDataSchema;

  protected override entityId(data: AccountJobData): string {
    return data.exportId ?? data.userId;
  }
}
