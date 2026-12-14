'use client';

import { isApiError } from '@lifebook/api-client';
import type { AskRequest, AskResponse, CitationRef, SearchResult } from '@lifebook/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { MessageCircleQuestionIcon, SendIcon, XIcon } from 'lucide-react';
import Link from 'next/link';
import { Dialog as DialogPrimitive } from 'radix-ui';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { useDiaries } from '../diaries/diary-queries';
import { quotaKey, useAiQuota } from '../entries/entry-queries';
import { answerParts, entryHref } from '../search/search-text';

interface Turn {
  id: string;
  question: string;
  response?: AskResponse;
  error?: string;
}

interface Scope {
  diaryId: string;
  from: string;
  to: string;
}

const NO_SCOPE: Scope = { diaryId: '', from: '', to: '' };
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });
const fieldClass = 'border-input bg-background h-8 rounded-md border px-2 text-xs';

function askError(error: unknown): string {
  if (isApiError(error, 'AI_QUOTA_EXCEEDED'))
    return 'You’ve asked all your questions for today. More tomorrow.';
  if (isApiError(error, 'AI_CONSENT_REQUIRED'))
    return 'AI is turned off, so questions can’t be answered.';
  if (isApiError(error, 'AI_UNAVAILABLE')) return 'Ask is busy right now. Try again in a minute.';
  return 'Something went wrong. Try asking again.';
}

function CitationChip({
  citation,
  onFollow,
  label,
}: {
  citation: CitationRef;
  onFollow: () => void;
  label: string;
}) {
  return (
    <Link
      href={entryHref(citation)}
      onClick={onFollow}
      aria-label={label}
      className="bg-primary/10 text-primary hover:bg-primary/20 mx-0.5 inline-flex items-center rounded-full px-1.5 align-baseline text-xs font-medium no-underline"
    >
      {citation.n}
    </Link>
  );
}

function MatchList({
  matches,
  onFollow,
  diaryName,
}: {
  matches: SearchResult[];
  onFollow: () => void;
  diaryName: (id: string) => string;
}) {
  return (
    <ul className="grid gap-1">
      {matches.map((match) => (
        <li key={match.entryId}>
          <Link
            href={entryHref(match)}
            onClick={onFollow}
            className="hover:bg-accent grid gap-0.5 rounded-md px-2 py-1.5 text-sm"
          >
            <span className="text-muted-foreground text-xs">
              {diaryName(match.diaryId)} · {dateFormat.format(new Date(match.entryDate))}
            </span>
            <span className="line-clamp-2">{match.snippet}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function Answer({
  response,
  onFollow,
  diaryName,
}: {
  response: AskResponse;
  onFollow: () => void;
  diaryName: (id: string) => string;
}) {
  const byNumber = new Map(response.citations.map((c) => [c.n, c]));
  const sourceLabel = (c: CitationRef) =>
    `Source ${String(c.n)}: ${diaryName(c.diaryId)}, ${dateFormat.format(new Date(c.entryDate))}`;

  if (response.kind === 'not_found') {
    return (
      <div className="grid gap-2">
        <p className="text-sm">{response.answer || 'I couldn’t find that in your diaries.'}</p>
        {response.matches.length > 0 && (
          <>
            <p className="text-muted-foreground text-xs">The closest entries:</p>
            <MatchList matches={response.matches} onFollow={onFollow} diaryName={diaryName} />
          </>
        )}
      </div>
    );
  }

  return (
    <div className="grid gap-2">
      {response.interpretedAs && (
        <p className="text-muted-foreground text-xs">Read as: “{response.interpretedAs}”</p>
      )}
      <p className="text-sm leading-relaxed whitespace-pre-line">
        {answerParts(response.answer).map((part, i) => {
          if ('text' in part) return <span key={i}>{part.text}</span>;
          const citation = byNumber.get(part.citation);
          return citation ? (
            <CitationChip
              key={i}
              citation={citation}
              onFollow={onFollow}
              label={sourceLabel(citation)}
            />
          ) : null;
        })}
      </p>
      {response.kind === 'list' && response.matches.length > 0 && (
        <MatchList matches={response.matches} onFollow={onFollow} diaryName={diaryName} />
      )}
      {response.citations.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-muted-foreground text-xs">Sources</span>
          {response.citations.map((citation) => (
            <Link
              key={citation.n}
              href={entryHref(citation)}
              onClick={onFollow}
              className="hover:bg-accent rounded-full border px-2 py-0.5 text-xs"
            >
              {citation.n} · {diaryName(citation.diaryId)},{' '}
              {dateFormat.format(new Date(citation.entryDate))}
            </Link>
          ))}
        </div>
      )}
      {response.kind === 'answer' && !response.grounded && (
        <p className="text-muted-foreground text-xs">
          Low confidence: this answer doesn’t point to a specific entry.
        </p>
      )}
      {response.cached && (
        <p className="text-muted-foreground text-xs">Answered before; nothing has changed since.</p>
      )}
    </div>
  );
}

/** Ask your diaries (AI-4): a chat with cited answers that link to the exact entry and moment. */
export function AskPanel({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [conversationId, setConversationId] = useState<string | undefined>();
  const [scope, setScope] = useState<Scope>(NO_SCOPE);
  const [question, setQuestion] = useState('');
  const diaries = useDiaries();
  const quota = useAiQuota();
  const queryClient = useQueryClient();
  const endRef = useRef<HTMLDivElement>(null);
  const left = quota.data?.quotas.find((q) => q.action === 'ask');
  const diaryName = (id: string) => diaries.data?.find((d) => d.id === id)?.name ?? 'Diary';
  const close = () => {
    onOpenChange(false);
  };

  const ask = useMutation({
    mutationFn: (body: AskRequest) => api.ask.ask(body),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: quotaKey });
    },
  });

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [turns]);

  const startOver = (next: Scope) => {
    setScope(next);
    setTurns([]);
    setConversationId(undefined);
  };

  const submit = () => {
    const text = question.trim();
    if (!text || ask.isPending) return;
    const id = crypto.randomUUID();
    setTurns((all) => [...all, { id, question: text }]);
    setQuestion('');
    const scopeBody = {
      ...(scope.diaryId && { diaryIds: [scope.diaryId] }),
      ...(scope.from && { from: scope.from }),
      ...(scope.to && { to: scope.to }),
    };
    ask.mutate(
      {
        question: text,
        ...(conversationId
          ? { conversationId }
          : Object.keys(scopeBody).length > 0 && { scope: scopeBody }),
      },
      {
        onSuccess: (response) => {
          setConversationId(response.conversationId);
          setTurns((all) => all.map((t) => (t.id === id ? { ...t, response } : t)));
        },
        onError: (error) => {
          setTurns((all) => all.map((t) => (t.id === id ? { ...t, error: askError(error) } : t)));
        },
      },
    );
  };

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/30" />
        <DialogPrimitive.Content className="bg-popover text-popover-foreground fixed inset-y-0 right-0 z-50 grid w-full max-w-lg grid-rows-[auto_auto_1fr_auto] border-l shadow-xl">
          <header className="flex items-start gap-3 border-b px-5 py-4">
            <div className="min-w-0 flex-1">
              <DialogPrimitive.Title className="text-lg font-semibold">
                Ask your diaries
              </DialogPrimitive.Title>
              <DialogPrimitive.Description className="text-muted-foreground text-sm">
                Answers come only from your entries, with links to each source.
              </DialogPrimitive.Description>
            </div>
            <DialogPrimitive.Close asChild>
              <Button variant="ghost" size="icon" aria-label="Close">
                <XIcon />
              </Button>
            </DialogPrimitive.Close>
          </header>

          <div
            className="flex flex-wrap items-center gap-2 border-b px-5 py-2"
            role="group"
            aria-label="Scope"
          >
            <select
              aria-label="Diaries to ask"
              className={fieldClass}
              value={scope.diaryId}
              onChange={(event) => {
                startOver({ ...scope, diaryId: event.target.value });
              }}
            >
              <option value="">All diaries</option>
              {diaries.data?.map((diary) => (
                <option key={diary.id} value={diary.id}>
                  {diary.name}
                </option>
              ))}
            </select>
            <label className="text-muted-foreground flex items-center gap-1 text-xs">
              From
              <input
                type="date"
                className={fieldClass}
                value={scope.from}
                onChange={(event) => {
                  startOver({ ...scope, from: event.target.value });
                }}
              />
            </label>
            <label className="text-muted-foreground flex items-center gap-1 text-xs">
              To
              <input
                type="date"
                className={fieldClass}
                value={scope.to}
                onChange={(event) => {
                  startOver({ ...scope, to: event.target.value });
                }}
              />
            </label>
            {turns.length > 0 && (
              <Button
                variant="ghost"
                size="sm"
                className="ml-auto"
                onClick={() => {
                  startOver(scope);
                }}
              >
                New conversation
              </Button>
            )}
          </div>

          <div className="overflow-y-auto px-5 py-4" aria-live="polite">
            {turns.length === 0 && (
              <div className="text-muted-foreground grid justify-items-center gap-2 py-10 text-center text-sm">
                <MessageCircleQuestionIcon className="size-8" aria-hidden />
                <p>Try “When did I start the project?” or “How have I been sleeping?”</p>
              </div>
            )}
            <ol className="grid gap-5">
              {turns.map((turn) => (
                <li key={turn.id} className="grid gap-2">
                  <p className="bg-primary text-primary-foreground justify-self-end rounded-2xl rounded-br-sm px-3 py-2 text-sm">
                    {turn.question}
                  </p>
                  <div className="bg-muted rounded-2xl rounded-bl-sm px-3 py-2">
                    {turn.response ? (
                      <Answer response={turn.response} onFollow={close} diaryName={diaryName} />
                    ) : turn.error ? (
                      <p role="alert" className="text-destructive text-sm">
                        {turn.error}
                      </p>
                    ) : (
                      <p className="text-muted-foreground text-sm">Looking through your entries…</p>
                    )}
                  </div>
                </li>
              ))}
            </ol>
            <div ref={endRef} />
          </div>

          <form
            className="grid gap-1.5 border-t px-5 py-3"
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <div className="flex gap-2">
              <textarea
                value={question}
                onChange={(event) => {
                  setQuestion(event.target.value);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    submit();
                  }
                }}
                rows={2}
                maxLength={500}
                aria-label="Your question"
                placeholder={conversationId ? 'Ask a follow-up…' : 'Ask about your diaries…'}
                className="border-input bg-background flex-1 resize-none rounded-md border px-3 py-2 text-sm"
              />
              <Button
                type="submit"
                size="icon"
                aria-label="Ask"
                disabled={!question.trim() || ask.isPending || left?.remaining === 0}
              >
                <SendIcon />
              </Button>
            </div>
            {left && (
              <p className="text-muted-foreground text-xs">
                {left.remaining} of {left.limit} questions left today
              </p>
            )}
          </form>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
