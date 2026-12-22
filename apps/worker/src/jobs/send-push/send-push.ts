import { DEVICE_FIELDS, userCipher, type KeyService } from '@lifebook/crypto';
import { schema, withUser } from '@lifebook/db';
import { notifyJobDataSchema, type NotifyJobData } from '@lifebook/jobs';
import type { ServerEvent } from '@lifebook/shared';
import type { Job } from 'bullmq';
import { and, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import { JobProcessor, type JobOutcome, type ProcessorDeps } from '../../runtime/job-processor';

const { devices } = schema;

/**
 * A push service such as Firebase. Messages carry ids and statuses only, never diary content.
 * No service is connected yet (Phase 6.4), so main.ts leaves this job and its routing off.
 */
export interface PushSender {
  /** `collapseKey` lets the phone replace a repeat instead of showing it twice. */
  send(message: {
    token: string;
    platform: 'android' | 'ios';
    event: ServerEvent;
    collapseKey: string;
  }): Promise<'sent' | 'unregistered'>;
}

/** Tells every signed-in phone of one user what happened; browsers hear it over GET /events. */
export class SendPushProcessor extends JobProcessor<NotifyJobData> {
  readonly name = 'send_push';
  protected readonly schema = notifyJobDataSchema;

  constructor(
    deps: ProcessorDeps,
    private readonly push: { keys: KeyService; sender: PushSender },
  ) {
    super(deps);
  }

  protected async handle({ userId, event }: NotifyJobData, job: Job): Promise<JobOutcome> {
    const phones = await withUser(this.deps.db, userId, (tx) =>
      tx
        .select()
        .from(devices)
        .where(
          and(
            inArray(devices.platform, ['android', 'ios']),
            isNull(devices.revokedAt),
            isNotNull(devices.pushTokenEnc),
          ),
        ),
    );
    if (phones.length === 0) return 'skipped';
    const cipher = await userCipher(this.push.keys, userId);

    const results = await Promise.allSettled(
      phones.map(async ({ id, platform, pushTokenEnc, keyVersion }) => {
        if (!pushTokenEnc || keyVersion === null || platform === 'web') return;
        const token = cipher.decrypt(DEVICE_FIELDS.pushToken, id, pushTokenEnc, keyVersion);
        const collapseKey = job.id ?? event.type;
        const result = await this.push.sender.send({ token, platform, event, collapseKey });
        if (result === 'sent') return;
        // The app was removed or its token replaced (scenario M5); keep a newer token.
        await withUser(this.deps.db, userId, (tx) =>
          tx
            .update(devices)
            .set({ pushTokenEnc: null })
            .where(and(eq(devices.id, id), eq(devices.pushTokenEnc, pushTokenEnc))),
        );
      }),
    );
    // One phone's failure must not keep the others from hearing; the retry repeats them quietly.
    const failed = results.find((result) => result.status === 'rejected');
    if (failed) throw failed.reason;
    return 'completed';
  }
}
