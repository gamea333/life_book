import { MicIcon, SparklesIcon } from 'lucide-react';
import { Paper } from '@/components/paper/paper';

/** A fictional diary page showing what a voice note becomes. */
export function ExamplePage() {
  return (
    <figure className="grid gap-3">
      <Paper theme={{ paper: 'cream', lines: 'lined', font: 'kalam' }}>
        <p className="text-paper-ink/70 flex items-center gap-1.5 font-sans text-xs leading-8">
          <MicIcon className="size-3.5" aria-hidden /> Voice note, 0:42
        </p>
        <p>
          Took the early train to see Meera. We walked by the lake until it rained, then sat in that
          tiny tea shop for two hours. She starts the new job on Monday. I’d forgotten how easy it
          is to talk to her.
        </p>
        <div className="bg-paper-ink/5 mt-6 grid gap-1 rounded-lg px-4 py-3 font-sans text-sm leading-relaxed">
          <p className="flex items-center gap-1.5 text-xs font-semibold">
            <SparklesIcon className="size-3.5" aria-hidden /> Summary
          </p>
          <p>A rainy day by the lake with Meera, who starts a new job on Monday.</p>
        </div>
      </Paper>
      <figcaption className="text-muted-foreground text-sm">
        An invented example. Yours starts empty.
      </figcaption>
    </figure>
  );
}
