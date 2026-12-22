'use client';

import Link from 'next/link';
import { toast } from 'sonner';
import { Skeleton } from '@/components/ui/skeleton';
import { CLOUD_SEARCH } from '../search/cloud-search';
import { useDiaries, useUpdateDiary } from '../diaries/diary-queries';
import { useSettings, useUpdateSettings } from './settings-queries';

/** A labelled on/off switch. */
function Toggle({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex items-center justify-between gap-4 text-sm">
      <span>{label}</span>
      <input
        type="checkbox"
        role="switch"
        className="accent-primary size-4"
        checked={checked}
        disabled={disabled}
        onChange={(e) => {
          onChange(e.target.checked);
        }}
      />
    </label>
  );
}

/** PRIV-1: AI consent for the account and each diary, explained in plain words. */
export function AiSection() {
  const settings = useSettings();
  const update = useUpdateSettings();
  const diaries = useDiaries();
  const updateDiary = useUpdateDiary();

  if (!settings.data) return <Skeleton className="h-32 w-full" />;
  const consent = settings.data.aiConsent;

  return (
    <div className="grid gap-4">
      <div className="text-muted-foreground grid gap-2 text-sm">
        <p>
          With AI on, Lifebook sends the words of your entries and the sound of your recordings to
          outside services to transcribe them, pull out what matters, write summaries and answer
          your questions: <strong>Groq</strong> (speech to text, analysis, answers) and{' '}
          <strong>Google Gemini</strong> (analysis, summaries, answers). They see only the text a
          task needs, never your account details, but on free plans they may keep it to improve
          their models.
        </p>
        <p>
          {CLOUD_SEARCH
            ? 'With AI on, Google Gemini also receives your entries and your searches, to find passages by meaning. With AI off, nothing is sent and search matches words only.'
            : 'Search runs on Lifebook’s own server and never sends your words anywhere.'}{' '}
          Without AI your diary still works: recordings play, and you can write, search and export
          as usual.{' '}
          <Link href="/privacy" className="underline underline-offset-4">
            How your data is protected
          </Link>
        </p>
      </div>
      <Toggle
        label="Use AI for my diaries"
        checked={consent}
        disabled={update.isPending}
        onChange={(aiConsent) => {
          update.mutate(
            { aiConsent },
            {
              onError: () => {
                toast.error('Couldn’t change this setting. Try again.');
              },
            },
          );
        }}
      />
      {consent && diaries.data && diaries.data.length > 0 && (
        <fieldset className="grid gap-2 border-t pt-4">
          <legend className="text-muted-foreground mb-2 text-xs font-medium uppercase">
            Per diary
          </legend>
          {diaries.data.map((diary) => (
            <Toggle
              key={diary.id}
              label={diary.locked ? `${diary.name} (locked: AI is always off)` : diary.name}
              checked={diary.aiEnabled}
              disabled={diary.locked || updateDiary.isPending}
              onChange={(aiEnabled) => {
                updateDiary.mutate({ id: diary.id, body: { version: diary.version, aiEnabled } });
              }}
            />
          ))}
        </fieldset>
      )}
    </div>
  );
}
