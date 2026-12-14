'use client';

import { isApiError } from '@lifebook/api-client';
import { useRouter } from 'next/navigation';
import { useState, type SyntheticEvent } from 'react';
import { toast } from 'sonner';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { useSession } from '../auth/use-session';

/** PRIV-3: deletes the account after asking for the password again. */
export function DeleteAccountSection() {
  const router = useRouter();
  const { forgetLocally } = useSession();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await api.account.remove({ password });
      forgetLocally();
      toast.success('Your account was deleted');
      router.replace('/login');
    } catch (err) {
      setError(
        isApiError(err, 'FORBIDDEN')
          ? 'That password isn’t right.'
          : 'Couldn’t delete the account. Try again.',
      );
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-3">
      <p className="text-muted-foreground text-sm">
        Deletes every diary, entry, recording and summary. You are signed out everywhere and your
        data can no longer be read at once; it is removed from storage within a day, and from
        backups within 35 days. Export first if you want a copy.
      </p>
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button variant="destructive" className="justify-self-start">
            Delete my account
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <form onSubmit={(e) => void submit(e)} className="grid gap-4">
            <AlertDialogTitle>Delete your account for good?</AlertDialogTitle>
            <AlertDialogDescription>
              This cannot be undone. Enter your password to confirm.
            </AlertDialogDescription>
            <FormField label="Password" error={error}>
              <Input
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                }}
              />
            </FormField>
            <AlertDialogFooter>
              <AlertDialogCancel type="button">Keep my account</AlertDialogCancel>
              <Button type="submit" variant="destructive" disabled={busy || !password}>
                {busy ? 'Deleting…' : 'Delete everything'}
              </Button>
            </AlertDialogFooter>
          </form>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
