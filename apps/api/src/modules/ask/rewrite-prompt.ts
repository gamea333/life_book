import { definePrompt } from '@lifebook/ai-gateway';
import { localDateSchema } from '@lifebook/shared';
import { z } from 'zod';

export interface HistoryTurn {
  question: string;
  /** The answer as the user saw it, citation markers removed, dates kept. */
  answer: string;
}

export interface RewriteInput {
  today: string;
  history: HistoryTurn[];
  question: string;
}

const STRATEGIES = ['relevant', 'earliest', 'latest', 'happiest', 'saddest', 'list'] as const;

/** Lenient: an unusable date or strategy is dropped rather than failing the rewrite. */
const optionalDate = localDateSchema
  .nullish()
  .catch(null)
  .transform((d) => d ?? null);

export const rewriteOutputSchema = z.object({
  question: z.string().trim().min(3).max(300),
  strategy: z
    .enum(STRATEGIES)
    .nullish()
    .catch(null)
    .transform((s) => s ?? null),
  from: optionalDate,
  to: optionalDate,
});
export type RewriteOutput = z.infer<typeof rewriteOutputSchema>;

/**
 * `rewrite_question@v1`: turns a follow-up ("and after that?") into a question that stands on
 * its own, with the dates and strategy it implies, so retrieval works unchanged. Runs on a small,
 * fast model; about 300 tokens a call.
 */
export const rewriteQuestionPrompt = definePrompt({
  id: 'rewrite_question',
  version: 'v1',
  purpose: 'rewrite',
  system:
    "Rewrite the last question of a conversation about the user's diary so it stands on its " +
    'own: replace pronouns and "that/then/after that" with the names, topics and dates they ' +
    "refer to. Keep the user's language and first person. Do not answer it. Reply with JSON " +
    'only: {"question":string,"strategy":"relevant"|"earliest"|"latest"|"happiest"|"saddest"|' +
    '"list"|null,"from":"YYYY-MM-DD"|null,"to":"YYYY-MM-DD"|null}. strategy: earliest for "first ' +
    'time / what happened next / after that", latest for "last time / before that", list for ' +
    '"every time / how many times", null otherwise. from/to only when the conversation implies ' +
    'dates (e.g. "after that" = the day after the last date mentioned).',
  render: ({ today, history, question }: RewriteInput) =>
    [
      `Today is ${today}.`,
      ...history.flatMap((t) => [`User: ${t.question}`, `Assistant: ${t.answer}`]),
      `User (rewrite this): ${question}`,
    ].join('\n'),
  output: rewriteOutputSchema,
  maxOutputTokens: 120,
  // Fake providers attach the previous question, which is what a rewrite mostly does.
  fixture: ({ history, question }: RewriteInput) => ({
    question: `${question} (following: ${history.at(-1)?.question ?? ''})`.slice(0, 300),
    strategy: null,
    from: null,
    to: null,
  }),
});
