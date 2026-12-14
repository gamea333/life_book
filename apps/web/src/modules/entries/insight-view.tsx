import type { EntryInsight } from '@lifebook/shared';
import { Badge } from '@/components/ui/badge';

const MOOD_WORDS: Record<number, string> = {
  [-2]: 'very low',
  [-1]: 'low',
  0: 'neutral',
  1: 'good',
  2: 'very good',
};

function NameList({ label, names }: { label: string; names: string[] }) {
  if (names.length === 0) return null;
  return (
    <div className="grid gap-1">
      <dt className="text-muted-foreground text-xs font-medium">{label}</dt>
      <dd className="text-sm">{names.join(', ')}</dd>
    </div>
  );
}

/** What analysis found in an entry: summary, mood, events, tags, people and places. */
export function InsightView({ insight }: { insight: EntryInsight }) {
  const { entities } = insight;
  return (
    <div className="grid gap-4">
      <p className="text-sm leading-relaxed">{insight.summary}</p>
      {insight.mood && (
        <p className="text-sm">
          <span className="text-muted-foreground">Mood: </span>
          {insight.mood.label}{' '}
          <span className="text-muted-foreground">({MOOD_WORDS[insight.mood.score] ?? ''})</span>
        </p>
      )}
      {insight.events.length > 0 && (
        <div className="grid gap-1">
          <h4 className="text-muted-foreground text-xs font-medium">Events</h4>
          <ul className="grid gap-1 text-sm">
            {insight.events.map((event, i) => (
              <li key={i} className="flex gap-2">
                {event.time && (
                  <span className="text-muted-foreground shrink-0">{event.time} ·</span>
                )}
                <span>{event.description}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {insight.tags.length > 0 && (
        <ul aria-label="Tags" className="flex flex-wrap gap-1">
          {insight.tags.map((tag) => (
            <li key={tag}>
              <Badge>{tag}</Badge>
            </li>
          ))}
        </ul>
      )}
      <dl className="grid gap-2">
        <NameList label="People" names={entities.people} />
        <NameList label="Places" names={entities.places} />
        <NameList label="Projects" names={entities.projects} />
      </dl>
    </div>
  );
}
