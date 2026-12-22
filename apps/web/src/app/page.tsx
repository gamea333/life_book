import { BookOpenIcon } from 'lucide-react';
import Link from 'next/link';
import { GUEST_DEMO_ENABLED } from '@/modules/guest/guest-demo-enabled';
import { ExamplePage } from '@/modules/landing/example-page';
import { LandingActions } from '@/modules/landing/landing-actions';

const SOURCE_URL = 'https://github.com/gamea333/life_book';

const FEATURES = [
  {
    title: 'Say it, film it or write it',
    text: 'Record in the browser, upload a file, or type on a ruled page. Each day becomes one page of your diary.',
  },
  {
    title: 'Read it back',
    text: 'Speech becomes text you can correct. Days and weeks get a short summary, with mood and tags.',
  },
  {
    title: 'Ask your diary',
    text: '“When did I last see Meera?” Answers come from your own entries and link to the ones they used.',
  },
];

const RECORDING_STEPS = [
  'The browser uploads it in parts, straight to private storage.',
  'A worker converts it with ffmpeg and encrypts it with your account’s own key.',
  'Speech to text, then analysis, each within a daily budget and with a fallback when a service is down.',
  'The text is indexed for search by word and by meaning.',
  'The page updates live as each step finishes.',
];

export default function LandingPage() {
  return (
    <div className="mx-auto max-w-5xl px-4 sm:px-6">
      <header className="flex items-center justify-between gap-4 py-5">
        <span className="flex items-center gap-2 text-lg font-semibold tracking-tight">
          <BookOpenIcon className="text-primary size-6" aria-hidden />
          Lifebook
        </span>
        <a href={SOURCE_URL} className="text-sm underline-offset-4 hover:underline">
          Source code
        </a>
      </header>

      <main id="main" className="grid gap-20 pt-10 pb-20 sm:pt-16">
        <section className="grid items-center gap-12 md:grid-cols-2">
          <div className="grid gap-6">
            <h1 className="text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
              Talk about your day. Keep it as a page.
            </h1>
            <p className="text-muted-foreground text-lg leading-relaxed">
              Lifebook is a private diary for your voice, video and writing. It writes down what you
              say, sums it up, and answers questions about it later.
            </p>
            <LandingActions />
            {GUEST_DEMO_ENABLED && (
              <p className="text-muted-foreground text-sm">
                No sign-up. You get your own empty diary for 24 hours, then it is deleted.
              </p>
            )}
          </div>
          <ExamplePage />
        </section>

        <section aria-labelledby="features" className="grid gap-6">
          <h2 id="features" className="text-2xl font-semibold tracking-tight">
            What you can do
          </h2>
          <div className="grid gap-8 md:grid-cols-3">
            {FEATURES.map(({ title, text }) => (
              <div key={title} className="grid content-start gap-2">
                <h3 className="font-semibold">{title}</h3>
                <p className="text-muted-foreground leading-relaxed">{text}</p>
              </div>
            ))}
          </div>
        </section>

        <div className="grid gap-12 md:grid-cols-2">
          <section aria-labelledby="privacy" className="grid content-start gap-3">
            <h2 id="privacy" className="text-2xl font-semibold tracking-tight">
              What stays private
            </h2>
            <p className="text-muted-foreground leading-relaxed">
              Entries, transcripts and recordings are encrypted where they are stored, with a key
              for each account. AI is off until you agree to it, and you can use the diary without
              it. A locked diary is encrypted on your own device, so not even the server can read
              it.
            </p>
            <Link href="/privacy" className="text-primary underline underline-offset-4">
              How your data is protected
            </Link>
          </section>

          <section aria-labelledby="pipeline" className="grid content-start gap-3">
            <h2 id="pipeline" className="text-2xl font-semibold tracking-tight">
              What happens to a recording
            </h2>
            <ol className="text-muted-foreground grid list-decimal gap-2 pl-5 leading-relaxed">
              {RECORDING_STEPS.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
            <p className="text-muted-foreground leading-relaxed">
              Built with Next.js, Fastify, Postgres and Redis.{' '}
              <a href={SOURCE_URL} className="text-primary underline underline-offset-4">
                Read the code and design notes
              </a>
            </p>
          </section>
        </div>
      </main>
    </div>
  );
}
