import type { Transaction } from './client';
import { outbox } from './schema';

/** Domain events relayed to background jobs (docs/SPEC.md Section 13). */
export type OutboxEvent =
  | { type: 'entry.text_changed'; entryId: string; userId: string }
  | { type: 'entry.deleted'; entryId: string; userId: string }
  | { type: 'diary.deleted'; diaryId: string; userId: string };

/**
 * Transactional outbox: written in the same transaction as the change, so an event exists if and
 * only if the change committed. Payloads carry ids only, never content.
 */
export async function appendOutboxEvent(tx: Transaction, event: OutboxEvent): Promise<void> {
  const [aggregateType] = event.type.split('.') as ['entry' | 'diary'];
  const aggregateId = 'entryId' in event ? event.entryId : event.diaryId;
  const { type, ...payload } = event;
  await tx.insert(outbox).values({ aggregateType, aggregateId, eventType: type, payload });
}
