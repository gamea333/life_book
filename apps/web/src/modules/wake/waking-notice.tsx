'use client';

import { LoaderCircleIcon } from 'lucide-react';
import { useEffect, useState } from 'react';

/** An awake server answers well within this time. */
const LIKELY_ASLEEP_MS = 3_000;

/** Shown while waiting for the server; explains itself when that takes long. */
export function WakingNotice({ title }: { title: string }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => {
      setSlow(true);
    }, LIKELY_ASLEEP_MS);
    return () => {
      clearTimeout(timer);
    };
  }, []);

  return (
    <div role="status" className="grid justify-items-center gap-3 py-6 text-center text-sm">
      <LoaderCircleIcon
        className="text-primary size-8 animate-spin motion-reduce:animate-none"
        aria-hidden
      />
      <p className="text-base font-medium">{title}</p>
      {slow && (
        <p className="text-muted-foreground max-w-xs">
          The server sleeps when nobody is using it and is waking up now. This takes about a minute;
          you can leave this page open.
        </p>
      )}
    </div>
  );
}
