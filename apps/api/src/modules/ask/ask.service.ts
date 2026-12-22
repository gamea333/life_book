import {
  AiQuotaExceededError,
  DeferredError,
  nextUtcMidnight,
  type AiGateway,
} from '@lifebook/ai-gateway';
import { INSIGHT_FIELDS, type UserCipher } from '@lifebook/crypto';
import { schema, withUser, type Database, type Transaction } from '@lifebook/db';
import {
  AppError,
  type AskRequest,
  type AskResponse,
  type AskScopeInput,
  type CitationRef,
  type SearchResult,
} from '@lifebook/shared';
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { fuseByChunk, fuseByEntry, type FusedHit } from '../search/rank-fusion';
import {
  embedQuery,
  keywordChunks,
  loadChunks,
  nearestChunks,
  webSearch,
  type LoadedChunk,
  type RetrievalScope,
} from '../search/retrieval';
import { makeSnippet } from '../search/snippet';
import { AskCache, dataVersion, type CachedAnswer } from './ask-cache';
import { askPrompt, type AskSource } from './ask-prompt';
import { validateCitations } from './citations';
import {
  createConversation,
  loadConversation,
  recentTurns,
  recordExchange,
} from './conversations.service';
import { carryOver, isFollowUp, type Turn } from './follow-up';
import { parseQuestionIntent, type AskStrategy, type DateRange } from './question-intent';
import { rewriteQuestionPrompt, type HistoryTurn } from './rewrite-prompt';
import { topicWords } from './topic-words';

const { diaries, entries, entryInsights, users } = schema;

/** Chunks taken from each of keyword and vector search (Section 16.2). */
const CANDIDATES = 30;
/** Sources sent to the model: about 2.5k tokens at most (Section 15.3, rule 8). */
export const MAX_SOURCES = 8;
/** At most this many sources from one entry, so one long entry cannot crowd out the rest. */
const MAX_SOURCES_PER_ENTRY = 2;
/**
 * Cosine similarity at which a chunk may be evidence without sharing a topic word with the
 * question. e5-small's scores are compressed: clearly unrelated questions score below ~0.78, but
 * related and merely similar-sounding passages overlap around 0.80–0.82. Below this line there is
 * no model call; above it the model sees the sources and may still answer `found: false`.
 */
export const MIN_SIMILARITY = 0.8;
/** Entries a list answer ("every time…") or a not-found reply shows. */
const MAX_LIST = 50;
const NEAREST_SHOWN = 3;

export const NOT_FOUND_ANSWER = "I couldn't find this in your diaries.";

export interface AskDeps {
  db: Database;
  redis: Redis;
  gateway: Pick<AiGateway, 'embed' | 'run'>;
  cache: AskCache;
  /** Questions a demo account may send to the model per IP per UTC day (DEMO-2). */
  demoAsksPerIp: number;
  clock?: () => Date;
}

interface Asker {
  userId: string;
  ip: string;
}

/** One piece of evidence: the chunk shown to the model and what a citation points at. */
interface Evidence {
  entryId: string;
  diaryId: string;
  entryDate: string;
  type: LoadedChunk['type'];
  title: string | null;
  text: string;
  startSec: number | null;
}

/**
 * "Ask your diary" (Section 16): answers a question from the user's own entries with numbered
 * citations, spending as little as possible. A repeated question is served from the cache while
 * the data is unchanged; weak evidence and "every time" questions are answered without a model;
 * only diaries with AI on are read. Each exchange is stored in a conversation, encrypted.
 */
export async function ask(
  deps: AskDeps,
  asker: Asker,
  cipher: UserCipher,
  request: AskRequest,
): Promise<AskResponse> {
  const now = deps.clock?.() ?? new Date();
  const { userId } = asker;
  const question = request.question;

  const context = await withUser(deps.db, userId, async (tx) => {
    const [user] = await tx
      .select({ timezone: users.timezone, isDemo: users.isDemo })
      .from(users)
      .where(eq(users.id, userId));
    const conversation = request.conversationId
      ? await loadConversation(tx, request.conversationId)
      : null;
    return {
      timezone: user?.timezone ?? 'UTC',
      isDemo: user?.isDemo ?? false,
      conversation,
      turns: conversation ? await recentTurns(tx, cipher, conversation.id) : [],
      version: await dataVersion(tx),
    };
  });

  const scope: AskScopeInput = request.scope ?? context.conversation?.scope ?? {};
  const today = localDate(now, context.timezone);
  const history = context.turns.map(historyTurn);
  const resolved = await resolveQuestion(deps, userId, question, context.turns, history, today);
  const range = intersect(scope, resolved.range);
  const cacheKey = AskCache.key(userId, {
    prompt: `${askPrompt.id}@${askPrompt.version}`,
    search: normalise(resolved.searchQuestion),
    asked: normalise(resolved.modelQuestion),
    strategy: resolved.strategy,
    range: resolved.range,
    exclude: resolved.excludeEntryIds,
    // A follow-up the model did not rewrite only makes sense with its conversation.
    history: resolved.interpretedAs ? null : history,
    scope,
    today,
    version: context.version,
  });

  let answer = await deps.cache.get(cipher, cacheKey);
  const cached = answer !== null;
  if (!answer) {
    answer =
      range === 'empty'
        ? notFound([])
        : await answerFresh(deps, asker, cipher, {
            searchQuestion: resolved.searchQuestion,
            modelQuestion: resolved.modelQuestion,
            history,
            excludeEntryIds: resolved.excludeEntryIds,
            today,
            strategy: resolved.strategy,
            scope: { diaryIds: scope.diaryIds, from: range?.from, to: range?.to, aiOnly: true },
            isDemo: context.isDemo,
            now,
          });
    await deps.cache.set(cipher, cacheKey, answer);
  }

  const stored = await withUser(deps.db, userId, async (tx) => {
    const conversationId =
      context.conversation?.id ?? (await createConversation(tx, cipher, userId, question, scope));
    const messageId = await recordExchange(tx, cipher, userId, conversationId, question, {
      text: answer.answer,
      citations: answer.citations,
    });
    return { conversationId, messageId };
  });
  return { ...stored, ...answer, interpretedAs: resolved.interpretedAs, cached };
}

/** How a question will be searched and asked, after reading it against the conversation. */
interface ResolvedQuestion {
  /** Text for keyword and vector search. */
  searchQuestion: string;
  /** The question the answer model sees. */
  modelQuestion: string;
  strategy: AskStrategy;
  range: DateRange | null;
  excludeEntryIds: string[];
  /** The standalone question a follow-up was rewritten to, shown to the user; else null. */
  interpretedAs: string | null;
}

/**
 * A new question is read by the rules. A follow-up is rewritten into a standalone question by a
 * small model; if that model is unavailable (no consent, budget spent, outage), the free rules
 * carry the previous topic and dates over instead.
 */
async function resolveQuestion(
  deps: AskDeps,
  userId: string,
  question: string,
  turns: Turn[],
  history: HistoryTurn[],
  today: string,
): Promise<ResolvedQuestion> {
  const last = turns.at(-1);
  if (!last || !isFollowUp(question)) {
    const intent = parseQuestionIntent(question, today);
    return {
      searchQuestion: question,
      modelQuestion: question,
      strategy: intent.strategy,
      range: intent.range,
      excludeEntryIds: [],
      interpretedAs: null,
    };
  }

  try {
    const rewrite = await deps.gateway.run(
      rewriteQuestionPrompt,
      { today, history, question },
      { userId, lane: 'interactive' },
    );
    const intent = parseQuestionIntent(rewrite.question, today);
    const range =
      rewrite.from || rewrite.to
        ? { from: rewrite.from ?? OPEN_FROM, to: rewrite.to ?? OPEN_TO }
        : intent.range;
    return {
      searchQuestion: rewrite.question,
      modelQuestion: rewrite.question,
      strategy: rewrite.strategy ?? intent.strategy,
      range,
      excludeEntryIds: [],
      interpretedAs: rewrite.question,
    };
  } catch (error) {
    if (!(error instanceof AppError || error instanceof DeferredError)) throw error;
  }

  const carried = carryOver(question, last);
  const intent = parseQuestionIntent(carried.question, today);
  return {
    searchQuestion: carried.question,
    // The answer model sees the conversation, so it can read the original question itself.
    modelQuestion: question,
    strategy: carried.strategy ?? intent.strategy,
    range:
      carried.from || carried.to
        ? { from: carried.from ?? OPEN_FROM, to: carried.to ?? OPEN_TO }
        : intent.range,
    excludeEntryIds: carried.excludeEntryIds ?? [],
    interpretedAs: null,
  };
}

const OPEN_FROM = '0001-01-01';
const OPEN_TO = '9999-12-31';
/** Longest piece of an earlier answer kept as context (~100 tokens). */
const HISTORY_ANSWER_CHARS = 400;

/** An earlier turn as context: citation markers removed (they named other sources), trimmed. */
function historyTurn(turn: Turn): HistoryTurn {
  const answer = turn.answer.replace(/\s*\[\d+(?:\s*,\s*\d+)*\]/g, '').trim();
  return {
    question: turn.question,
    answer:
      answer.length > HISTORY_ANSWER_CHARS ? `${answer.slice(0, HISTORY_ANSWER_CHARS)}…` : answer,
  };
}

interface FreshInput {
  searchQuestion: string;
  modelQuestion: string;
  history: HistoryTurn[];
  excludeEntryIds: string[];
  today: string;
  strategy: AskStrategy;
  scope: RetrievalScope;
  isDemo: boolean;
  now: Date;
}

async function answerFresh(
  deps: AskDeps,
  asker: Asker,
  cipher: UserCipher,
  input: FreshInput,
): Promise<CachedAnswer> {
  const { searchQuestion: question, strategy } = input;
  const vector =
    strategy === 'happiest' || strategy === 'saddest'
      ? null
      : await embedQuery(deps.gateway, asker.userId, question);

  const gathered = await withUser(deps.db, asker.userId, async (tx) => {
    const none: FusedHit[] = [];
    if (strategy === 'happiest' || strategy === 'saddest') {
      const evidence = await moodEvidence(tx, cipher, input.scope, strategy);
      return { evidence, matches: [], evidenceHits: none };
    }
    const found = withoutEntries(
      await candidates(tx, vector, question, input.scope),
      input.excludeEntryIds,
    );
    if (strategy === 'list') {
      const matches = await listMatches(tx, cipher, question, found);
      return { evidence: [], matches, evidenceHits: none };
    }
    const evidence = await pickEvidence(tx, cipher, found, strategy);
    const matches =
      evidence.length === 0 ? await nearestMatches(tx, cipher, question, found.all) : [];
    return { evidence, matches, evidenceHits: found.relevant };
  });

  if (strategy === 'list') {
    const count = gathered.matches.length;
    if (count === 0) return notFound([]);
    const first = gathered.matches[0]?.entryDate ?? '';
    const last = gathered.matches.at(-1)?.entryDate ?? '';
    const text =
      count === 1
        ? `Found 1 entry, on ${first}.`
        : `Found ${String(count)} entries, from ${first} to ${last}.`;
    return { kind: 'list', answer: text, grounded: true, citations: [], matches: gathered.matches };
  }
  // Weak evidence (or no entries at all): say so without spending a model call (Section 16.3).
  if (gathered.evidence.length === 0) return notFound(gathered.matches);

  if (input.isDemo) await chargeDemoAsk(deps, asker.ip, input.now);
  const sources: AskSource[] = gathered.evidence.map((e, i) => ({
    n: i + 1,
    label: labelOf(e),
    text: e.text,
  }));
  const { answer: raw, found } = await deps.gateway.run(
    askPrompt,
    {
      question: input.modelQuestion,
      strategy,
      today: input.today,
      sources,
      history: input.history,
    },
    { userId: asker.userId, lane: 'interactive', quota: { action: 'ask' } },
  );
  // The sources were near the question but did not answer it: show them as the closest matches.
  if (!found) {
    const closest = await withUser(deps.db, asker.userId, (tx) =>
      nearestMatches(tx, cipher, question, gathered.evidenceHits),
    );
    return notFound(closest);
  }
  const { text, cited } = validateCitations(raw, sources.length);
  const citations: CitationRef[] = cited.flatMap((n) => {
    const e = gathered.evidence[n - 1];
    return e
      ? [
          {
            n,
            entryId: e.entryId,
            diaryId: e.diaryId,
            entryDate: e.entryDate,
            startSec: e.startSec,
          },
        ]
      : [];
  });
  return { kind: 'answer', answer: text, grounded: citations.length > 0, citations, matches: [] };
}

function notFound(matches: SearchResult[]): CachedAnswer {
  return { kind: 'not_found', answer: NOT_FOUND_ANSWER, grounded: false, citations: [], matches };
}

/** Drops entries already shown ("tell me more"). */
function withoutEntries(found: Candidates, excluded: string[]): Candidates {
  if (excluded.length === 0) return found;
  const skip = new Set(excluded);
  return {
    all: found.all.filter((hit) => !skip.has(hit.entryId)),
    relevant: found.relevant.filter((hit) => !skip.has(hit.entryId)),
  };
}

interface Candidates {
  /** Every candidate chunk, fused best first. */
  all: FusedHit[];
  /** The candidates that count as evidence: a shared topic word, or close enough in meaning. */
  relevant: (FusedHit & { entryDate: string })[];
}

async function candidates(
  tx: Transaction,
  vector: number[] | null,
  question: string,
  scope: RetrievalScope,
): Promise<Candidates> {
  const words = topicWords(question);
  const keyword =
    words.length > 0
      ? await keywordChunks(tx, webSearch(words.join(' or ')), scope, CANDIDATES)
      : [];
  const near = vector ? await nearestChunks(tx, vector, scope, CANDIDATES) : [];
  const dates = new Map([...keyword, ...near].map((hit) => [hit.chunkId, hit.entryDate]));
  const evidence = new Set([
    ...keyword.map((hit) => hit.chunkId),
    ...near.filter((hit) => hit.similarity >= MIN_SIMILARITY).map((hit) => hit.chunkId),
  ]);
  const all = fuseByChunk([keyword, near]);
  return {
    all,
    relevant: all
      .filter((hit) => evidence.has(hit.chunkId))
      .map((hit) => ({ ...hit, entryDate: dates.get(hit.chunkId) ?? '' })),
  };
}

/**
 * The sources for the model: the most relevant chunks, or for "first"/"last" questions the
 * relevant chunks in date order, so the earliest (or latest) evidence is source [1].
 */
async function pickEvidence(
  tx: Transaction,
  cipher: UserCipher,
  found: Candidates,
  strategy: AskStrategy,
): Promise<Evidence[]> {
  const ordered = [...found.relevant];
  if (strategy === 'earliest' || strategy === 'latest') {
    const sign = strategy === 'earliest' ? 1 : -1;
    ordered.sort((a, b) => sign * a.entryDate.localeCompare(b.entryDate) || b.score - a.score);
  }
  const perEntry = new Map<string, number>();
  const chosen: string[] = [];
  for (const hit of ordered) {
    const used = perEntry.get(hit.entryId) ?? 0;
    if (used >= MAX_SOURCES_PER_ENTRY) continue;
    perEntry.set(hit.entryId, used + 1);
    chosen.push(hit.chunkId);
    if (chosen.length === MAX_SOURCES) break;
  }
  return (await loadChunks(tx, cipher, chosen)).map(evidenceOf);
}

/** "Every time…": each entry with evidence, oldest first, with a snippet. */
async function listMatches(
  tx: Transaction,
  cipher: UserCipher,
  question: string,
  found: Candidates,
): Promise<SearchResult[]> {
  const entriesFound = fuseByEntry([found.relevant]).slice(0, MAX_LIST);
  const results = await describe(tx, cipher, question, entriesFound);
  return results.sort((a, b) => a.entryDate.localeCompare(b.entryDate));
}

/** For a not-found reply: the closest entries anyway, so the user can look for themselves. */
function nearestMatches(
  tx: Transaction,
  cipher: UserCipher,
  question: string,
  all: FusedHit[],
): Promise<SearchResult[]> {
  const byEntry = fuseByEntry([all]).slice(0, NEAREST_SHOWN);
  return describe(tx, cipher, question, byEntry);
}

async function describe(
  tx: Transaction,
  cipher: UserCipher,
  question: string,
  hits: FusedHit[],
): Promise<SearchResult[]> {
  const scores = new Map(hits.map((hit) => [hit.chunkId, hit.score]));
  const loaded = await loadChunks(
    tx,
    cipher,
    hits.map((hit) => hit.chunkId),
  );
  return loaded.map((chunk) => ({
    entryId: chunk.entryId,
    diaryId: chunk.diaryId,
    entryDate: chunk.entryDate,
    type: chunk.type,
    title: chunk.title,
    source: chunk.source,
    snippet: makeSnippet(chunk.text, question),
    startSec: chunk.startSec,
    endSec: chunk.endSec,
    score: scores.get(chunk.chunkId) ?? 0,
  }));
}

/** "Happiest"/"saddest": the entries with the highest (or lowest) mood, through their summaries. */
async function moodEvidence(
  tx: Transaction,
  cipher: UserCipher,
  scope: RetrievalScope,
  strategy: 'happiest' | 'saddest',
): Promise<Evidence[]> {
  const where = [
    isNotNull(entryInsights.moodScore),
    isNotNull(entryInsights.summaryEnc),
    isNull(entries.deletedAt),
    isNull(diaries.deletedAt),
    eq(diaries.locked, false),
    eq(diaries.aiEnabled, true),
  ];
  if (scope.diaryIds?.length) where.push(inArray(entries.diaryId, scope.diaryIds));
  if (scope.from) where.push(gte(entries.entryDate, scope.from));
  if (scope.to) where.push(lte(entries.entryDate, scope.to));
  const rows = await tx
    .select({
      entryId: entries.id,
      diaryId: entries.diaryId,
      entryDate: entries.entryDate,
      type: entries.type,
      moodScore: entryInsights.moodScore,
      moodLabel: entryInsights.moodLabel,
      summaryEnc: entryInsights.summaryEnc,
      keyVersion: entryInsights.keyVersion,
    })
    .from(entryInsights)
    .innerJoin(entries, eq(entries.id, entryInsights.entryId))
    .innerJoin(diaries, eq(diaries.id, entries.diaryId))
    .where(and(...where))
    .orderBy(
      strategy === 'happiest' ? desc(entryInsights.moodScore) : asc(entryInsights.moodScore),
      desc(entries.entryDate),
    )
    .limit(MAX_SOURCES);
  return rows.flatMap((row) =>
    row.summaryEnc
      ? [
          {
            entryId: row.entryId,
            diaryId: row.diaryId,
            entryDate: row.entryDate,
            type: row.type,
            title: row.moodLabel ? `mood: ${row.moodLabel}` : null,
            text: cipher.decrypt(
              INSIGHT_FIELDS.summary,
              row.entryId,
              row.summaryEnc,
              row.keyVersion,
            ),
            startSec: null,
          },
        ]
      : [],
  );
}

function evidenceOf(chunk: LoadedChunk): Evidence {
  return {
    entryId: chunk.entryId,
    diaryId: chunk.diaryId,
    entryDate: chunk.entryDate,
    type: chunk.type,
    title: chunk.title,
    text: chunk.text,
    startSec: chunk.startSec,
  };
}

/** `2026-07-20 · voice note at 03:12 · "Pitch day"`: what the model may say about a source. */
function labelOf(e: Evidence): string {
  const parts = [e.entryDate];
  if (e.type === 'audio' || e.type === 'video') {
    const kind = e.type === 'audio' ? 'voice note' : 'video';
    parts.push(e.startSec !== null ? `${kind} at ${clockTime(e.startSec)}` : kind);
  }
  if (e.type === 'image') parts.push('photo caption');
  if (e.title) parts.push(`"${e.title}"`);
  return parts.join(' · ');
}

function clockTime(seconds: number): string {
  const s = Math.floor(seconds);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/** Starting the demo again gives a fresh account, so guests are also capped per IP (DEMO-2). */
async function chargeDemoAsk(deps: AskDeps, ip: string, now: Date): Promise<void> {
  const key = `ask-demo:${ip}:${now.toISOString().slice(0, 10)}`;
  const used = await deps.redis.incr(key);
  if (used === 1) await deps.redis.expire(key, 2 * 24 * 60 * 60);
  if (used > deps.demoAsksPerIp) {
    throw new AiQuotaExceededError('ask', new Date(nextUtcMidnight(now.getTime())));
  }
}

/** The user's calendar date at `now`. */
function localDate(now: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

/** The dates both the scope and the question allow; `empty` when they do not overlap. */
function intersect(scope: AskScopeInput, range: DateRange | null): DateRange | null | 'empty' {
  const from = [scope.from, range?.from]
    .filter((d): d is string => Boolean(d))
    .sort()
    .at(-1);
  const to = [scope.to, range?.to].filter((d): d is string => Boolean(d)).sort()[0];
  if (from && to && from > to) return 'empty';
  if (!from && !to) return null;
  return { from: from ?? '0001-01-01', to: to ?? '9999-12-31' };
}

/** The question without its case, spacing and closing punctuation. */
const normalise = (question: string) =>
  /^.*[^?.!\s]/.exec(question.toLowerCase().replace(/\s+/g, ' ').trim())?.[0] ?? '';
