'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { goToGoogle } from './google-sign-in';

/** `next`: the page to open once signed in. */
export function GoogleButton({ next = '/diaries' }: { next?: string }) {
  const [leaving, setLeaving] = useState(false);
  return (
    <Button
      type="button"
      variant="outline"
      className="w-full"
      disabled={leaving}
      onClick={() => {
        setLeaving(true);
        void goToGoogle(next);
      }}
    >
      <svg viewBox="0 0 24 24" aria-hidden>
        <path
          fill="#4285F4"
          d="M22.5 12.3c0-.8-.1-1.5-.2-2.3H12v4.3h5.9a5 5 0 0 1-2.2 3.3v2.8h3.6c2-1.9 3.2-4.7 3.2-8.1z"
        />
        <path
          fill="#34A853"
          d="M12 23c3 0 5.5-1 7.3-2.7l-3.6-2.8c-1 .7-2.2 1.1-3.7 1.1-2.9 0-5.3-1.9-6.2-4.5H2.2V17A11 11 0 0 0 12 23z"
        />
        <path fill="#FBBC05" d="M5.8 14.1a6.6 6.6 0 0 1 0-4.2V7.1H2.2a11 11 0 0 0 0 9.9z" />
        <path
          fill="#EA4335"
          d="M12 5.4c1.6 0 3.1.6 4.2 1.6l3.2-3.2A11 11 0 0 0 2.2 7.1l3.6 2.8C6.7 7.3 9.1 5.4 12 5.4z"
        />
      </svg>
      Continue with Google
    </Button>
  );
}
