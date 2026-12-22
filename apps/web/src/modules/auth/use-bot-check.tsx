'use client';

import { useCallback, useRef, type ReactNode } from 'react';

/** Set together with the API's TURNSTILE_SECRET; without it no check runs. */
const SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

interface Turnstile {
  render(
    element: HTMLElement,
    options: {
      sitekey: string;
      appearance: 'interaction-only';
      callback: (token: string) => void;
      'error-callback': () => void;
    },
  ): string;
  remove(widgetId: string): void;
}

declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

let loading: Promise<void> | null = null;

function loadTurnstile(): Promise<void> {
  loading ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT_URL;
    script.onload = () => {
      resolve();
    };
    script.onerror = () => {
      loading = null;
      script.remove();
      reject(new Error('The bot check could not be loaded'));
    };
    document.head.append(script);
  });
  return loading;
}

/**
 * AUTH-8: Cloudflare Turnstile, shown only to visitors it wants to ask something. Put `widget` in
 * the form and send `await token()` with it. Each token works once, so every attempt gets its own.
 */
export function useBotCheck(): {
  widget: ReactNode;
  token: () => Promise<{ turnstileToken?: string }>;
} {
  const holder = useRef<HTMLDivElement>(null);
  const shown = useRef<string | null>(null);

  const token = useCallback(async () => {
    if (!SITE_KEY || !holder.current) return {};
    try {
      await loadTurnstile();
    } catch {
      // Blocked or offline. The server decides, and its answer explains what to do.
      return {};
    }
    const { turnstile } = window;
    const element = holder.current;
    if (!turnstile) return {};
    if (shown.current !== null) turnstile.remove(shown.current);
    return new Promise<{ turnstileToken?: string }>((resolve) => {
      shown.current = turnstile.render(element, {
        sitekey: SITE_KEY,
        appearance: 'interaction-only',
        callback: (turnstileToken) => {
          resolve({ turnstileToken });
        },
        'error-callback': () => {
          resolve({});
        },
      });
    });
  }, []);

  return { widget: SITE_KEY ? <div ref={holder} /> : null, token };
}
