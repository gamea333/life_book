'use client';

import { isApiError } from '@lifebook/api-client';
import type { DiaryResponse } from '@lifebook/shared';
import { useQueryClient } from '@tanstack/react-query';
import { LockIcon } from 'lucide-react';
import { useState, type SyntheticEvent } from 'react';
import { toast } from 'sonner';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { diaryKeys } from '../diaries/diary-queries';
import { createLock, MIN_PASSPHRASE_LENGTH } from './locked-crypto';
import { lockedKeys } from './locked-keys';

/** Locks an empty diary with a passphrase: from then on it is encrypted on this device. */
export function LockDiaryDialog({ diary }: { diary: DiaryResponse }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const [confirm, setConfirm] = useState('');
  const [understood, setUnderstood] = useState(false);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const tooShort = passphrase.length < MIN_PASSPHRASE_LENGTH;
  const mismatch = confirm.length > 0 && confirm !== passphrase;

  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    if (tooShort || confirm !== passphrase || !understood) return;
    setBusy(true);
    setError(undefined);
    try {
      const { key, request } = await createLock(diary.id, passphrase, diary.version);
      await api.diaries.lock(diary.id, request);
      lockedKeys.set(diary.id, key);
      await queryClient.invalidateQueries({ queryKey: diaryKeys.all });
      toast.success(`${diary.name} is locked`);
      setOpen(false);
    } catch (err) {
      setError(
        isApiError(err, 'VALIDATION_FAILED')
          ? 'Only a diary without entries can be locked. Start a new diary to keep locked.'
          : isApiError(err, 'VERSION_CONFLICT')
            ? 'This diary changed meanwhile. Close this and try again.'
            : 'Couldn’t lock the diary. Try again.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">
          <LockIcon /> Lock diary
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={(e) => void submit(e)} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>Lock “{diary.name}” with a passphrase</DialogTitle>
            <DialogDescription>
              Entries are encrypted in your browser before they are saved; Lifebook only ever stores
              them scrambled. AI features stay off for this diary, and it holds written entries
              only.
            </DialogDescription>
          </DialogHeader>
          <Alert variant="warning">
            <p>
              <strong>There is no way to recover a forgotten passphrase.</strong> Without it, the
              entries in this diary can never be read again, by you or by us. Locking cannot be
              undone.
            </p>
          </Alert>
          <FormField
            label="Passphrase"
            hint={`At least ${String(MIN_PASSPHRASE_LENGTH)} characters. A few unrelated words work well.`}
            error={passphrase.length > 0 && tooShort ? 'Too short' : undefined}
          >
            <Input
              type="password"
              autoComplete="new-password"
              value={passphrase}
              onChange={(e) => {
                setPassphrase(e.target.value);
              }}
            />
          </FormField>
          <FormField
            label="Repeat passphrase"
            error={mismatch ? 'The passphrases differ' : undefined}
          >
            <Input
              type="password"
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => {
                setConfirm(e.target.value);
              }}
            />
          </FormField>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={understood}
              onChange={(e) => {
                setUnderstood(e.target.checked);
              }}
            />
            I understand that a forgotten passphrase means these entries are lost.
          </label>
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button
              type="submit"
              disabled={busy || tooShort || confirm !== passphrase || !understood}
            >
              {busy ? 'Locking…' : 'Lock diary'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
