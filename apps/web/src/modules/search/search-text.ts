export interface TextPart {
  text: string;
  match: boolean;
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The words of a query worth highlighting: two letters or more, longest first. */
export function queryTerms(query: string): string[] {
  const words = query
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 2);
  return [...new Set(words)].sort((a, b) => b.length - a.length);
}

/**
 * Splits text into plain and matching parts, so the words of the query can be shown highlighted
 * (case-insensitive, also inside longer words: "fund" marks "funding").
 */
export function highlightParts(text: string, query: string): TextPart[] {
  const terms = queryTerms(query);
  if (terms.length === 0 || text === '') return [{ text, match: false }];
  const pattern = new RegExp(`(${terms.map(escapeRegExp).join('|')})`, 'giu');
  return text
    .split(pattern)
    .filter((part) => part !== '')
    .map((part) => ({ text: part, match: terms.includes(part.toLowerCase()) }));
}

/**
 * Address of an entry on its day page, opening its detail (and the recording at `startSec`).
 * Used by search results and Ask citations.
 */
export function entryHref(target: {
  diaryId: string;
  entryDate: string;
  entryId: string;
  startSec?: number | null;
}): string {
  const params = new URLSearchParams({ entry: target.entryId });
  if (target.startSec !== undefined && target.startSec !== null && target.startSec > 0) {
    params.set('t', String(Math.floor(target.startSec)));
  }
  return `/diaries/${target.diaryId}/${target.entryDate}?${params.toString()}`;
}

export type AnswerPart = { text: string } | { citation: number };

/** Splits an answer at its `[n]` citation markers ("[1]", "[2, 3]", "[1][2]"). */
export function answerParts(answer: string): AnswerPart[] {
  const parts: AnswerPart[] = [];
  const marker = /\[(\d+(?:\s*,\s*\d+)*)\]/g;
  let last = 0;
  for (const found of answer.matchAll(marker)) {
    if (found.index > last) parts.push({ text: answer.slice(last, found.index) });
    for (const n of (found[1] ?? '').split(',')) parts.push({ citation: Number(n.trim()) });
    last = found.index + found[0].length;
  }
  if (last < answer.length) parts.push({ text: answer.slice(last) });
  return parts;
}
