import { createWriteStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { createDecryptStream } from '@lifebook/crypto';
import { tiptapToPlainText } from '@lifebook/shared';
import type { ObjectStore } from '@lifebook/storage';
import { ZipFile } from 'yazl';
import type { ExportContents, ExportedEntry, ExportedMedia } from './export-contents';

const README = `Lifebook export
===============

lifebook.json   Everything as data: account, diaries, entries (text, transcripts, insights),
                and daily and weekly summaries. Media entries list their files under "files".
days/           One Markdown file per diary and day, easy to read anywhere.
media/          Voice and video recordings and photos, decrypted, by diary and day.

Entries of locked diaries stay encrypted ("lockedContent"): only the diary's passphrase opens
them, and Lifebook never had it. The diary's "lock" holds the Argon2id settings a client
needs, with the passphrase, to derive the key (XChaCha20-Poly1305).
`;

const EXTENSIONS: Record<string, string> = {
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/mpeg': 'mp3',
  'audio/ogg': 'ogg',
  'audio/webm': 'webm',
  'audio/wav': 'wav',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'image/jpeg': 'jpg',
};

/** A file-name-safe version of a diary name, kept readable. */
export function folderName(index: number, name: string): string {
  const safe = name
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `${String(index + 1).padStart(2, '0')}-${safe || 'diary'}`;
}

/** Local time of day of an entry, `HH:MM`. */
function localTime(entry: ExportedEntry): string {
  const local = new Date(Date.parse(entry.recordedAt) + entry.tzOffsetMinutes * 60_000);
  return local.toISOString().slice(11, 16);
}

const mediaPath = (folder: string, entry: ExportedEntry, media: ExportedMedia) =>
  `media/${folder}/${entry.entryDate}/${entry.id}-${media.kind}.${EXTENSIONS[media.mime] ?? 'bin'}`;

function entryHeading(entry: ExportedEntry): string {
  const kind =
    entry.status === 'LOCKED'
      ? 'Locked entry'
      : entry.type === 'audio'
        ? 'Voice note'
        : entry.type === 'video'
          ? 'Video'
          : entry.type === 'image'
            ? 'Photo'
            : 'Entry';
  return `## ${localTime(entry)} · ${entry.title ?? kind}`;
}

function entryBody(entry: ExportedEntry, files: string[]): string {
  if (entry.status === 'LOCKED') return '_Encrypted with the diary passphrase._';
  const parts: string[] = [];
  if (entry.content) parts.push(tiptapToPlainText(entry.content));
  if (entry.transcript?.text) parts.push(entry.transcript.text);
  if (entry.note) parts.push(`Note: ${entry.note}`);
  for (const file of files) parts.push(`[${file.split('/').at(-1) ?? file}](../../${file})`);
  return parts.join('\n\n') || '_No text._';
}

function dayMarkdown(
  diaryName: string,
  date: string,
  dayEntries: { entry: ExportedEntry; files: string[] }[],
  summary: string | null,
): string {
  const lines = [`# ${diaryName} — ${date}`, ''];
  if (summary) lines.push(`> ${summary.replace(/\n/g, '\n> ')}`, '');
  for (const { entry, files } of dayEntries) {
    lines.push(entryHeading(entry), '', entryBody(entry, files), '');
  }
  return lines.join('\n');
}

function daySummaryText(content: unknown): string | null {
  if (typeof content !== 'object' || content === null) return null;
  const { period, summary } = content as { period?: unknown; summary?: unknown };
  return period === 'day' && typeof summary === 'string' ? summary : null;
}

/**
 * Writes the export ZIP to `path` (PRIV-2): README, `lifebook.json`, a Markdown file per diary and
 * day, and each recording decrypted as it is streamed in. Returns the ZIP's size in bytes.
 */
export async function writeExportArchive(
  path: string,
  contents: ExportContents,
  media: { store: ObjectStore; key: Buffer },
  now = new Date(),
): Promise<number> {
  const zip = new ZipFile();
  const written = pipeline(zip.outputStream, createWriteStream(path));
  const options = { mtime: now };

  const folders = new Map(contents.diaries.map((d, i) => [d.id, folderName(i, d.name)]));
  const filesOf = new Map<string, string[]>();
  for (const entry of contents.entries) {
    const folder = folders.get(entry.diaryId) ?? 'diary';
    const files: string[] = [];
    for (const item of entry.media) {
      const file = mediaPath(folder, entry, item);
      files.push(file);
      // Opened only when the archive reaches it: one storage read at a time.
      zip.addReadStreamLazy(file, { ...options, compress: false }, (callback) => {
        media.store.getObject(item.storageKey).then(
          (object) => {
            if (!object) {
              callback(new Error('A stored media file is missing'), undefined as never);
              return;
            }
            const plain = createDecryptStream({ key: media.key, assetId: item.assetId });
            object.body.on('error', (err) => plain.destroy(err));
            callback(null, object.body.pipe(plain));
          },
          (err: unknown) => {
            callback(err, undefined as never);
          },
        );
      });
    }
    filesOf.set(entry.id, files);
  }

  const data = {
    format: 'lifebook-export',
    version: 1,
    exportedAt: now.toISOString(),
    ...contents,
    entries: contents.entries.map(({ media: _media, ...entry }) => ({
      ...entry,
      files: filesOf.get(entry.id) ?? [],
    })),
  };
  zip.addBuffer(Buffer.from(README), 'README.txt', options);
  zip.addBuffer(Buffer.from(JSON.stringify(data, null, 2)), 'lifebook.json', options);

  for (const diary of contents.diaries) {
    const folder = folders.get(diary.id) ?? 'diary';
    const byDay = new Map<string, { entry: ExportedEntry; files: string[] }[]>();
    for (const entry of contents.entries) {
      if (entry.diaryId !== diary.id) continue;
      const day = byDay.get(entry.entryDate) ?? [];
      day.push({ entry, files: filesOf.get(entry.id) ?? [] });
      byDay.set(entry.entryDate, day);
    }
    for (const [date, dayEntries] of byDay) {
      const summary = contents.summaries.find(
        (s) => s.diaryId === diary.id && s.period === 'day' && s.periodStart === date,
      );
      const markdown = dayMarkdown(
        diary.name,
        date,
        dayEntries,
        daySummaryText(summary?.content ?? null),
      );
      zip.addBuffer(Buffer.from(markdown), `days/${folder}/${date}.md`, options);
    }
  }

  zip.end();
  await written;
  return (await stat(path)).size;
}
