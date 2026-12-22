'use client';

import './globals.css';

/** Replaces the whole document when even the root layout failed, so it depends on nothing. */
export default function GlobalError({ reset }: { reset: () => void }) {
  return (
    <html lang="en">
      <body>
        <title>Lifebook stopped working</title>
        <main role="alert" className="mx-auto grid max-w-md gap-3 px-4 py-24 text-center">
          <h1 className="text-2xl font-semibold">Lifebook stopped working</h1>
          <p>Saved entries are safe.</p>
          <button type="button" onClick={reset} className="text-primary underline">
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
