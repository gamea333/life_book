'use client';

import { MessageCircleQuestionIcon, SearchIcon } from 'lucide-react';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Button } from '@/components/ui/button';
import { AskPanel } from '../ask/ask-panel';
import { SearchDialog } from '../search/search-dialog';

/** Search (also ⌘K / Ctrl+K) and Ask, in the top bar of every signed-in page. */
export function HeaderTools() {
  const [searching, setSearching] = useState(false);
  const [asking, setAsking] = useState(false);
  // The platform is known only in the browser; the server renders the Ctrl form.
  const apple = useSyncExternalStore(
    () => () => undefined,
    () => /Mac|iPhone|iPad/.test(navigator.userAgent),
    () => false,
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setAsking(false);
        setSearching(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  return (
    <>
      <Button
        variant="outline"
        className="text-muted-foreground w-full max-w-sm min-w-0 shrink justify-start font-normal"
        aria-keyshortcuts="Control+K Meta+K"
        onClick={() => {
          setSearching(true);
        }}
      >
        <SearchIcon aria-hidden />
        <span className="truncate">Search your diaries</span>
        <kbd
          aria-hidden
          className="bg-muted ml-auto hidden rounded px-1.5 font-sans text-[10px] sm:inline"
        >
          {apple ? '⌘K' : 'Ctrl K'}
        </kbd>
      </Button>
      <Button
        variant="ghost"
        className="px-2.5 sm:px-4"
        aria-label="Ask your diaries"
        onClick={() => {
          setAsking(true);
        }}
      >
        <MessageCircleQuestionIcon aria-hidden />
        <span className="hidden sm:inline">Ask</span>
      </Button>
      <SearchDialog open={searching} onOpenChange={setSearching} />
      <AskPanel open={asking} onOpenChange={setAsking} />
    </>
  );
}
