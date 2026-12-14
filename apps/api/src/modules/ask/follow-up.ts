import type { CitationRef } from '@lifebook/shared';
import type { AskStrategy } from './question-intent';
import { topicWords } from './topic-words';

/** The previous question and what was answered, as a follow-up needs them. */
export interface Turn {
  question: string;
  answer: string;
  citations: CitationRef[];
}

/**
 * Whether a question in a conversation leans on what came before ("and after that?", "what about
 * Arjun?", "why was he upset?"). Errs towards yes: a needless rewrite costs one small call, a
 * missed one gives a wrong answer.
 */
/** Openings that continue a conversation. */
const CONTINUES =
  /^(and|but|so|then|also|or|what about|how about|why|what else|anything else|tell me more|more)\b/;
/** Words that point back; "this"/"that" only when they do not name a period ("this year"). */
const POINTS_BACK =
  /\b(he|she|it|they|him|her|them|his|their|its|those|these|there|then|same|again|earlier|more|else|(?:this|that)(?!\s+(?:year|month|week|day|morning|evening|night|time)\b))\b/;
/** Hinglish: "uske baad", "woh", "usne", "phir". */
const HINGLISH_BACK = /\b(uske|usne|usko|woh|wo|phir|fir|baad|pehle)\b/;

export function isFollowUp(question: string): boolean {
  const q = question.toLowerCase().trim();
  if (q.split(/\s+/).filter(Boolean).length <= 4) return true;
  return CONTINUES.test(q) || POINTS_BACK.test(q) || HINGLISH_BACK.test(q);
}

export interface CarriedQuestion {
  /** The text to search with. */
  question: string;
  strategy?: AskStrategy;
  from?: string;
  to?: string;
  /** Entries already shown, for "tell me more". */
  excludeEntryIds?: string[];
}

const dayAfter = (date: string, days: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/**
 * The free way to read a follow-up (no model): reuse the previous turn's topic, and its cited
 * dates for "after that" / "before that". Used when no rewriting model is available.
 */
export function carryOver(question: string, previous: Turn): CarriedQuestion {
  const q = question.toLowerCase();
  const topic = topicWords(previous.question).join(' ');
  const dates = previous.citations.map((c) => c.entryDate).sort();
  const merged = `${topic} ${question}`.trim();

  if (
    /\b(after (that|this|it)|then what|what happened next|what next|and then|afterwards|later on|uske baad|phir kya)\b/.test(
      q,
    )
  ) {
    const last = dates.at(-1);
    return { question: merged, strategy: 'earliest', ...(last && { from: dayAfter(last, 1) }) };
  }
  if (/\b(before (that|this|it)|prior to that|earlier than that|usse pehle)\b/.test(q)) {
    const first = dates[0];
    return { question: merged, strategy: 'latest', ...(first && { to: dayAfter(first, -1) }) };
  }
  if (
    /^(tell me )?more\b|\bwhat else\b|\banything else\b|\bgo on\b|\bmore about (that|it|this)\b/.test(
      q,
    )
  ) {
    return {
      question: previous.question,
      excludeEntryIds: [...new Set(previous.citations.map((c) => c.entryId))],
    };
  }
  return { question: merged };
}
