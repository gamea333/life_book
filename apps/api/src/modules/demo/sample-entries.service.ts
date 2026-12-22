import { INSIGHT_FIELDS, type UserCipher } from '@lifebook/crypto';
import { schema, type Transaction } from '@lifebook/db';
import {
  addDays,
  AppError,
  putDiaryRequestSchema,
  type SampleEntriesResponse,
  type TiptapDoc,
} from '@lifebook/shared';
import { eq } from 'drizzle-orm';
import { v5 as uuidv5 } from 'uuid';
import { putDiary } from '../diaries/diaries.service';
import { localDate } from '../entries/entry-date';
import { putTextEntry } from '../entries/entries.service';
import { SAMPLE_DIARY_NAME, SAMPLE_ENTRIES } from './sample-entries';

const { diaries, entries, entryInsights, users } = schema;

const toDoc = (paragraphs: string[]): TiptapDoc => ({
  type: 'doc',
  content: paragraphs.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })),
});

/**
 * DEMO-3: puts the sample entries, with their ready-made insights, into a diary of their own.
 * The analysis job then finds each insight up to date and goes straight to search indexing. Ids
 * derive from the user, so a repeated call adds nothing and changes nothing the guest edited.
 * Must run inside withUser(userId).
 */
export async function addSampleEntries(
  tx: Transaction,
  cipher: UserCipher,
  userId: string,
  now: Date,
): Promise<SampleEntriesResponse> {
  // Locked so that two clicks at once cannot both find the samples missing.
  const [user] = await tx
    .select({ isDemo: users.isDemo, timezone: users.timezone })
    .from(users)
    .where(eq(users.id, userId))
    .for('update');
  if (!user?.isDemo) throw new AppError('FORBIDDEN', 'Sample entries are for the demo only');

  const diaryId = uuidv5('samples', userId);
  const [existing] = await tx
    .select({ deletedAt: diaries.deletedAt })
    .from(diaries)
    .where(eq(diaries.id, diaryId));
  if (existing?.deletedAt) {
    throw new AppError('BAD_REQUEST', 'You deleted the sample diary; start a new demo to see it');
  }
  if (existing) return { diaryId };

  await putDiary(
    tx,
    cipher,
    userId,
    diaryId,
    putDiaryRequestSchema.parse({ name: SAMPLE_DIARY_NAME, template: 'project', aiEnabled: true }),
  );

  const today = localDate(user.timezone, now);
  for (const sample of SAMPLE_ENTRIES) {
    const id = uuidv5(`samples/${sample.key}`, userId);
    const entryDate = addDays(today, -sample.daysAgo);
    await putTextEntry(
      tx,
      cipher,
      userId,
      id,
      {
        diaryId,
        type: 'text',
        entryDate,
        // Shown as 19:30 local time, whatever the guest's timezone.
        recordedAt: `${entryDate}T19:30:00Z`,
        tzOffsetMinutes: 0,
        title: sample.title,
        content: toDoc(sample.paragraphs),
      },
      now,
    );
    const [entry] = await tx
      .select({ contentHash: entries.contentHash })
      .from(entries)
      .where(eq(entries.id, id));
    const { summary, events, entities, tags, mood } = sample.insight;
    await tx.insert(entryInsights).values({
      entryId: id,
      userId,
      summaryEnc: cipher.encrypt(INSIGHT_FIELDS.summary, id, summary),
      eventsEnc: cipher.encrypt(INSIGHT_FIELDS.events, id, JSON.stringify(events)),
      entitiesEnc: cipher.encrypt(INSIGHT_FIELDS.entities, id, JSON.stringify(entities)),
      tags,
      moodScore: mood?.score ?? null,
      moodLabel: mood?.label ?? null,
      promptVersion: 'sample@v1',
      model: 'none',
      sourceHash: entry?.contentHash ?? null,
      stale: false,
      keyVersion: cipher.keyVersion,
    });
  }
  return { diaryId };
}
