/**
 * Development seed: two verified users with diaries and a fortnight of text entries.
 * Drives the real API in-process (validation, encryption, outbox and sync rows included) and uses
 * fixed ids, so re-running it is a no-op. Refuses to run outside development.
 *
 *   pnpm db:seed
 */
import { loadKeyringFromEnv } from '@lifebook/crypto';
import type { TiptapDoc } from '@lifebook/shared';
import type { FastifyInstance } from 'fastify';
import { v5 as uuidv5 } from 'uuid';
import { buildApp } from '../src/app';
import { loadApiConfig } from '../src/config';
import type { EmailMessage, Mailer } from '../src/lib/mailer';
import { DEFAULT_RATE_LIMITS, type RateLimits } from '../src/plugins/rate-limit';
import { createServices } from '../src/services';

const PASSWORD = 'lantern-orchard-river-2026';
const NAMESPACE = '6f1c8a52-3d0e-4b7a-9a43-2f7d6c1e5b90';
const seedId = (name: string) => uuidv5(name, NAMESPACE);

interface SeedDiary {
  key: string;
  name: string;
  template: string;
  notes: string[];
}

const USERS: { email: string; displayName: string; timezone: string; diaries: SeedDiary[] }[] = [
  {
    email: 'alice@example.com',
    displayName: 'Alice',
    timezone: 'Asia/Kolkata',
    diaries: [
      {
        key: 'personal',
        name: 'Personal',
        template: 'personal',
        notes: [
          'Slow morning with chai on the balcony. Called Mum.',
          'Finished the novel I started last month. The ending surprised me.',
          'Long walk by the lake after dinner; the city felt quiet.',
        ],
      },
      {
        key: 'gym',
        name: 'Gym',
        template: 'gym',
        notes: [
          'Squats 5x5 at 60 kg, felt strong. Ten minutes of mobility work.',
          'Easy 5 km run, average pace 6:10.',
          'Rest day. Stretching and a short swim.',
        ],
      },
    ],
  },
  {
    email: 'bob@example.com',
    displayName: 'Bob',
    timezone: 'Europe/London',
    diaries: [
      {
        key: 'startup',
        name: 'Startup',
        template: 'startup',
        notes: [
          'Three customer calls. Everyone asks for the export feature.',
          'Shipped the onboarding fix; sign-up completion up noticeably.',
          'Investor update drafted. Need to tighten the metrics section.',
        ],
      },
    ],
  },
];

function doc(text: string): TiptapDoc {
  return { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] };
}

function isoDaysAgo(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
}

class CapturingMailer implements Mailer {
  readonly sent: EmailMessage[] = [];
  send(message: EmailMessage): Promise<void> {
    this.sent.push(message);
    return Promise.resolve();
  }
}

async function call(
  app: FastifyInstance,
  method: 'POST' | 'PUT',
  url: string,
  payload: unknown,
  token?: string,
) {
  const response = await app.inject({
    method,
    url,
    payload: payload as Record<string, unknown>,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
  if (response.statusCode >= 400) {
    throw new Error(
      `${method} ${url} failed with ${String(response.statusCode)}: ${response.body}`,
    );
  }
  return response;
}

async function main() {
  const config = loadApiConfig();
  if (config.NODE_ENV !== 'development') {
    throw new Error('The dev seed only runs with NODE_ENV=development');
  }
  const mailer = new CapturingMailer();
  const services = createServices(config, { keyring: loadKeyringFromEnv(), mailer });
  // The seed registers and logs in repeatedly; keep it out of the real rate-limit counters.
  const rateLimits = Object.fromEntries(
    Object.keys(DEFAULT_RATE_LIMITS).map((name) => [name, { max: 1_000, windowMs: 60_000 }]),
  ) as unknown as RateLimits;
  const app = await buildApp({
    config,
    services,
    rateLimits,
    rateLimitNamespace: 'lifebook-seed-rl:',
  });

  try {
    for (const user of USERS) {
      await call(app, 'POST', '/v1/auth/register', {
        email: user.email,
        password: PASSWORD,
        displayName: user.displayName,
        timezone: user.timezone,
      });
      await app.authService.drainEmails();
      // Only a first registration sends a verification link; re-runs find the user verified already.
      const link = mailer.sent.filter((m) => m.to === user.email && /token=/.test(m.text)).at(-1);
      const token = link && /token=([\w-]+)/.exec(link.text)?.[1];
      if (token && /verify/i.test(link.subject)) {
        await call(app, 'POST', '/v1/auth/verify-email', { token });
      }

      const login = await call(app, 'POST', '/v1/auth/login', {
        email: user.email,
        password: PASSWORD,
        device: { name: 'Dev seed', platform: 'web' },
      });
      const { accessToken } = login.json<{ accessToken: string }>();

      let entryCount = 0;
      for (const diary of user.diaries) {
        const diaryId = seedId(`${user.email}/${diary.key}`);
        await call(
          app,
          'PUT',
          `/v1/diaries/${diaryId}`,
          { name: diary.name, template: diary.template },
          accessToken,
        );

        for (let day = 0; day < 14; day++) {
          const text = diary.notes[day % diary.notes.length] as string;
          const entryDate = isoDaysAgo(day);
          await call(
            app,
            'PUT',
            `/v1/entries/${seedId(`${user.email}/${diary.key}/${String(day)}`)}`,
            {
              diaryId,
              type: 'text',
              entryDate,
              recordedAt: `${entryDate}T09:00:00Z`,
              tzOffsetMinutes: 0,
              content: doc(text),
            },
            accessToken,
          );
          entryCount++;
        }
      }
      console.log(
        `seeded ${user.email}: ${String(user.diaries.length)} diaries, ${String(entryCount)} entries`,
      );
    }
    console.log(`password for seeded users: ${PASSWORD}`);
  } finally {
    await app.close();
    await services.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
