import {
  DIARY_FIELDS,
  ENTRY_FIELDS,
  INSIGHT_FIELDS,
  SUMMARY_FIELDS,
  TRANSCRIPT_FIELDS,
  type UserCipher,
} from '@lifebook/crypto';
import { schema, type Transaction } from '@lifebook/db';
import type { TiptapDoc } from '@lifebook/shared';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';

const { diaries, entries, entryInsights, mediaAssets, summaries, transcripts, users } = schema;

/** Media kinds worth exporting: what the app plays, not working copies or thumbnails. */
const EXPORTED_MEDIA = ['audio_normalized', 'video_720p', 'photo'] as const;

export interface ExportedMedia {
  assetId: string;
  kind: (typeof EXPORTED_MEDIA)[number];
  mime: string;
  storageKey: string;
}

export interface ExportedEntry {
  id: string;
  diaryId: string;
  type: string;
  status: string;
  entryDate: string;
  recordedAt: string;
  tzOffsetMinutes: number;
  title: string | null;
  content: TiptapDoc | null;
  note: string | null;
  /** Locked diaries: the client-sealed entry, base64; only the diary passphrase opens it. */
  lockedContent: string | null;
  durationSeconds: number | null;
  transcript: { language: string | null; text: string; segments: unknown } | null;
  insight: {
    summary: string | null;
    events: unknown;
    entities: unknown;
    metrics: unknown;
    tags: string[] | null;
    mood: { score: number; label: string | null } | null;
  } | null;
  media: ExportedMedia[];
}

export interface ExportContents {
  account: {
    email: string;
    displayName: string;
    timezone: string;
    locale: string;
    createdAt: string;
  };
  diaries: {
    id: string;
    name: string;
    template: string;
    icon: string | null;
    color: string | null;
    aiEnabled: boolean;
    locked: boolean;
    /** Locked diaries: what a client needs, with the passphrase, to open `lockedContent`. */
    lock: { salt: string; opsLimit: number; memLimit: number } | null;
    archived: boolean;
    createdAt: string;
  }[];
  entries: ExportedEntry[];
  summaries: {
    diaryId: string | null;
    period: string;
    periodStart: string;
    periodEnd: string;
    content: unknown;
    generatedAt: string | null;
  }[];
}

const json = (text: string): unknown => JSON.parse(text);

/**
 * Everything in one account, decrypted, for the export (PRIV-2): deleted diaries and entries are
 * left out. Media files are listed, not read; the archive streams them. Must run inside
 * withUser(userId).
 */
export async function readExportContents(
  tx: Transaction,
  cipher: UserCipher,
  userId: string,
): Promise<ExportContents> {
  const [user] = await tx.select().from(users).where(eq(users.id, userId));
  if (!user) throw new Error('The account no longer exists');

  const diaryRows = await tx
    .select()
    .from(diaries)
    .where(isNull(diaries.deletedAt))
    .orderBy(asc(diaries.sortOrder), asc(diaries.createdAt));
  const diaryIds = diaryRows.map((d) => d.id);

  const entryRows = diaryIds.length
    ? await tx
        .select()
        .from(entries)
        .where(and(inArray(entries.diaryId, diaryIds), isNull(entries.deletedAt)))
        .orderBy(asc(entries.entryDate), asc(entries.recordedAt))
    : [];
  const entryIds = entryRows.map((e) => e.id);
  const [transcriptRows, insightRows, mediaRows] = entryIds.length
    ? await Promise.all([
        tx.select().from(transcripts).where(inArray(transcripts.entryId, entryIds)),
        tx.select().from(entryInsights).where(inArray(entryInsights.entryId, entryIds)),
        tx
          .select()
          .from(mediaAssets)
          .where(
            and(
              inArray(mediaAssets.entryId, entryIds),
              inArray(mediaAssets.kind, [...EXPORTED_MEDIA]),
              eq(mediaAssets.encrypted, true),
              isNull(mediaAssets.deletedAt),
            ),
          ),
      ])
    : [[], [], []];
  const summaryRows = diaryIds.length
    ? await tx
        .select()
        .from(summaries)
        .where(inArray(summaries.diaryId, diaryIds))
        .orderBy(asc(summaries.periodStart))
    : [];

  const transcriptOf = new Map(transcriptRows.map((t) => [t.entryId, t]));
  const insightOf = new Map(insightRows.map((i) => [i.entryId, i]));
  const mediaOf = new Map<string, ExportedMedia[]>();
  for (const asset of mediaRows) {
    const list = mediaOf.get(asset.entryId) ?? [];
    list.push({
      assetId: asset.id,
      kind: asset.kind as ExportedMedia['kind'],
      mime: asset.mime,
      storageKey: asset.storageKey,
    });
    mediaOf.set(asset.entryId, list);
  }

  return {
    account: {
      email: user.email,
      displayName: user.displayName,
      timezone: user.timezone,
      locale: user.locale,
      createdAt: user.createdAt.toISOString(),
    },
    diaries: diaryRows.map((d) => ({
      id: d.id,
      name: cipher.decrypt(DIARY_FIELDS.name, d.id, d.nameEnc, d.keyVersion),
      template: d.template,
      icon: d.icon,
      color: d.color,
      aiEnabled: d.aiEnabled,
      locked: d.locked,
      lock:
        d.locked && d.lockSalt && d.lockKdfParams
          ? {
              salt: d.lockSalt.toString('base64'),
              opsLimit: d.lockKdfParams.opsLimit,
              memLimit: d.lockKdfParams.memLimit,
            }
          : null,
      archived: d.archivedAt !== null,
      createdAt: d.createdAt.toISOString(),
    })),
    entries: entryRows.map((e) => {
      const content = cipher.decryptNullable(
        ENTRY_FIELDS.content,
        e.id,
        e.contentEnc,
        e.keyVersion,
      );
      const t = transcriptOf.get(e.id);
      const i = insightOf.get(e.id);
      const openInsight = (field: keyof typeof INSIGHT_FIELDS, value: Buffer | null) =>
        i ? cipher.decryptNullable(INSIGHT_FIELDS[field], e.id, value, i.keyVersion) : null;
      const parsed = (text: string | null) => (text === null ? null : json(text));
      return {
        id: e.id,
        diaryId: e.diaryId,
        type: e.type,
        status: e.status,
        entryDate: e.entryDate,
        recordedAt: e.recordedAt.toISOString(),
        tzOffsetMinutes: e.tzOffsetMinutes,
        title: cipher.decryptNullable(ENTRY_FIELDS.title, e.id, e.titleEnc, e.keyVersion),
        content: content === null ? null : (json(content) as TiptapDoc),
        note: cipher.decryptNullable(ENTRY_FIELDS.note, e.id, e.noteEnc, e.keyVersion),
        lockedContent: e.lockedContent?.toString('base64') ?? null,
        durationSeconds: e.durationSeconds,
        transcript: t
          ? {
              language: t.language,
              text: cipher.decrypt(TRANSCRIPT_FIELDS.text, e.id, t.textEnc, t.keyVersion),
              segments: json(
                cipher.decrypt(TRANSCRIPT_FIELDS.segments, e.id, t.segmentsEnc, t.keyVersion),
              ),
            }
          : null,
        insight: i
          ? {
              summary: openInsight('summary', i.summaryEnc),
              events: parsed(openInsight('events', i.eventsEnc)),
              entities: parsed(openInsight('entities', i.entitiesEnc)),
              metrics: parsed(openInsight('metrics', i.metricsEnc)),
              tags: i.tags,
              mood: i.moodScore === null ? null : { score: i.moodScore, label: i.moodLabel },
            }
          : null,
        media: mediaOf.get(e.id) ?? [],
      };
    }),
    summaries: summaryRows
      .filter((s) => s.contentEnc !== null && s.keyVersion !== null)
      .map((s) => ({
        diaryId: s.diaryId,
        period: s.period,
        periodStart: s.periodStart,
        periodEnd: s.periodEnd,
        content: json(
          cipher.decrypt(
            SUMMARY_FIELDS.content,
            s.id,
            s.contentEnc as Buffer,
            s.keyVersion as number,
          ),
        ),
        generatedAt: s.generatedAt?.toISOString() ?? null,
      })),
  };
}
