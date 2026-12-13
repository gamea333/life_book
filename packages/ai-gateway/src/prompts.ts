import type { z } from 'zod';
import type { Purpose } from './types';

/**
 * A versioned prompt with the schema its answer must satisfy. Bump `version` whenever the wording
 * changes: the response cache and stored analyses key on it.
 */
export interface PromptDefinition<I, O> {
  id: string;
  version: string;
  purpose: Exclude<Purpose, 'transcribe' | 'embed'>;
  system: string;
  render: (input: I) => string;
  output: z.ZodType<O>;
  /** A fixed cap, or one that grows with the input (e.g. per entry in a batch). */
  maxOutputTokens: number | ((input: I) => number);
  /** A valid canned answer for fake providers (dev and tests). */
  fixture: (input: I) => O;
}

export function definePrompt<I, O>(definition: PromptDefinition<I, O>): PromptDefinition<I, O> {
  return definition;
}

/** Extracts the JSON object from a reply that may be wrapped in a code fence or prose. */
export function extractJson(text: string): unknown {
  const trimmed = text.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  const candidate = fenced?.[1] ?? trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start === -1 || end <= start) throw new SyntaxError('no JSON object found');
    return JSON.parse(candidate.slice(start, end + 1));
  }
}

export const REPAIR_PROMPT =
  'Your previous reply was not valid JSON for the required format. ' +
  'Reply again with only the corrected JSON object, with no commentary and no code fences.';
