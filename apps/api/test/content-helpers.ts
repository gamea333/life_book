import { randomUUID } from 'node:crypto';
import type { DiaryResponse, EntryResponse, TiptapDoc } from '@lifebook/shared';
import type { FastifyInstance } from 'fastify';
import { bearer } from './auth-helpers';

export function textDoc(...paragraphs: string[]): TiptapDoc {
  return {
    type: 'doc',
    content: paragraphs.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })),
  };
}

export function putDiary(
  app: FastifyInstance,
  token: string,
  body: Record<string, unknown> = {},
  id: string = randomUUID(),
) {
  return app.inject({
    method: 'PUT',
    url: `/v1/diaries/${id}`,
    headers: bearer(token),
    payload: { name: 'Personal', ...body },
  });
}

export async function createDiary(
  app: FastifyInstance,
  token: string,
  body: Record<string, unknown> = {},
): Promise<DiaryResponse> {
  const response = await putDiary(app, token, body);
  if (response.statusCode !== 200) throw new Error(`createDiary failed: ${response.body}`);
  return response.json<DiaryResponse>();
}

export function putEntry(
  app: FastifyInstance,
  token: string,
  diaryId: string,
  body: Record<string, unknown> = {},
  id: string = randomUUID(),
) {
  return app.inject({
    method: 'PUT',
    url: `/v1/entries/${id}`,
    headers: bearer(token),
    payload: {
      diaryId,
      type: 'text',
      entryDate: '2026-12-01',
      recordedAt: '2026-12-01T08:00:00+05:30',
      tzOffsetMinutes: 330,
      content: textDoc('A quiet morning.'),
      ...body,
    },
  });
}

export async function createEntry(
  app: FastifyInstance,
  token: string,
  diaryId: string,
  body: Record<string, unknown> = {},
): Promise<EntryResponse> {
  const response = await putEntry(app, token, diaryId, body);
  if (response.statusCode !== 200) throw new Error(`createEntry failed: ${response.body}`);
  return response.json<EntryResponse>();
}
