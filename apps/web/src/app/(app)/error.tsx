'use client';

import Link from 'next/link';
import { Button } from '@/components/ui/button';

/** A page that failed to render, with the diaries list and top bar still working around it. */
export default function AppError({ reset }: { reset: () => void }) {
  return (
    <div role="alert" className="mx-auto grid max-w-md gap-3 py-16 text-center">
      <h1 className="text-xl font-semibold">This page stopped working</h1>
      <p className="text-muted-foreground">
        Saved entries are safe. Try again, or go back to your diaries.
      </p>
      <div className="flex justify-center gap-2">
        <Button onClick={reset}>Try again</Button>
        <Button asChild variant="outline">
          <Link href="/diaries">Your diaries</Link>
        </Button>
      </div>
    </div>
  );
}
