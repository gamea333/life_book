import { z } from 'zod';

/** `POST /demo/samples` (DEMO-3): the diary now holding the sample entries. */
export const sampleEntriesResponseSchema = z.object({ diaryId: z.uuid() });
export type SampleEntriesResponse = z.infer<typeof sampleEntriesResponseSchema>;
