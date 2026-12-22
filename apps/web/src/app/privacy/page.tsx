import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { CLOUD_SEARCH } from '@/modules/search/cloud-search';

export const metadata: Metadata = { title: 'Privacy and encryption' };

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid gap-2">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

/** PRIV-4: what Lifebook can and cannot see, said plainly. */
export default function PrivacyPage() {
  return (
    <main className="mx-auto grid max-w-2xl gap-6 px-4 py-10 leading-relaxed">
      <header className="grid gap-2">
        <Link href="/" className="text-muted-foreground text-sm underline-offset-4 hover:underline">
          ← Lifebook
        </Link>
        <h1 className="text-3xl font-semibold tracking-tight">How your diary is protected</h1>
        <p className="text-muted-foreground">
          The short version: everything you write and record is encrypted where it is stored, only
          you can see it in the app, and locked diaries are encrypted on your own device so that not
          even Lifebook can read them.
        </p>
      </header>

      <Section title="Encrypted where it is stored">
        <p>
          Entries, transcripts, summaries, diary names and recordings are encrypted with a key that
          belongs to your account alone (AES-256-GCM). That key is itself encrypted with a master
          key kept outside the database, so a copy of the database or of the file storage on its own
          reveals nothing. Every database query is also limited to your own rows.
        </p>
        <p>
          This protects against stolen backups and curious eyes on the storage. It does not protect
          against someone who takes over the running server: to transcribe, analyse and search your
          entries, the server has to decrypt them while it works on them. If that is not good enough
          for some of your writing, use a locked diary.
        </p>
      </Section>

      <Section title="Locked diaries: encrypted on your device">
        <p>
          A locked diary is encrypted in your browser with a key made from a passphrase only you
          know (Argon2id, then XChaCha20-Poly1305). Lifebook stores scrambled text it cannot read.
          That is why locked diaries have no AI, no search and no summaries, and why a forgotten
          passphrase cannot be reset: there is no copy of it anywhere.
        </p>
      </Section>

      <Section title="AI is your choice">
        <p>
          AI features are off until you turn them on, for your account and for each diary. When they
          are on, the words of your entries and the sound of your recordings go to outside services:
          Groq for speech to text, analysis and answers, and Google Gemini for analysis, summaries
          and answers. They receive only the text a task needs, never your name or email. On their
          free plans they may keep that text to improve their models. Each time the server decrypts
          an entry for AI, it writes an audit record.
        </p>
        <p>
          {CLOUD_SEARCH
            ? 'Search by meaning uses AI too: with AI on, the text of your entries and what you search for also go to Google Gemini, which turns them into numeric fingerprints. With AI off, nothing is sent and search matches words only.'
            : 'Search is different: the index is built on Lifebook’s own server and your words never leave it for that.'}
        </p>
        <p>
          Some of what search needs is stored without encryption: the word stems used for keyword
          search, the numeric fingerprints used for finding similar passages, and the tags and mood
          of an entry. They are only ever readable for your own account.
        </p>
      </Section>

      <Section title="Your data stays yours">
        <p>
          You can export everything, as data and as readable pages with your recordings, at any time
          from Settings. Deleting your account signs you out everywhere and destroys your key at
          once, which makes everything stored unreadable; the files and rows themselves are removed
          within a day, and encrypted backups age out within 35 days.
        </p>
      </Section>
    </main>
  );
}
