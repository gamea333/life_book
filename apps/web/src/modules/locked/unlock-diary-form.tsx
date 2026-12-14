'use client';

import type { DiaryResponse } from '@lifebook/shared';
import { LockIcon } from 'lucide-react';
import { useState, type SyntheticEvent } from 'react';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { unlockDiary, WrongPassphraseError } from './locked-crypto';
import { lockedKeys } from './locked-keys';

/** Asks for a locked diary's passphrase and keeps the key in memory for this visit. */
export function UnlockDiaryForm({ diary }: { diary: DiaryResponse }) {
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    if (!diary.lock) return;
    setBusy(true);
    setError(undefined);
    try {
      lockedKeys.set(diary.id, await unlockDiary(diary.id, diary.lock, passphrase));
    } catch (err) {
      setError(err instanceof WrongPassphraseError ? err.message : 'Couldn’t unlock. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={(e) => void submit(e)}
      className="mx-auto grid max-w-sm gap-4 py-8 font-sans"
      aria-label="Unlock diary"
    >
      <div className="grid gap-1 text-center">
        <LockIcon className="text-paper-ink/60 mx-auto size-6" aria-hidden />
        <h2 className="text-lg font-semibold">This diary is locked</h2>
        <p className="text-paper-ink/70 text-sm">
          Its pages are encrypted on your device. Enter the passphrase to read and write them.
        </p>
      </div>
      <FormField label="Passphrase" error={error}>
        <Input
          type="password"
          autoComplete="current-password"
          autoFocus
          value={passphrase}
          onChange={(e) => {
            setPassphrase(e.target.value);
          }}
        />
      </FormField>
      <Button type="submit" disabled={busy || passphrase.length === 0}>
        {busy ? 'Unlocking…' : 'Unlock'}
      </Button>
    </form>
  );
}
