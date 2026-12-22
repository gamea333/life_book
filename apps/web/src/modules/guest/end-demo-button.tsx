'use client';

import { useState, type ComponentProps } from 'react';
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
import { api } from '@/lib/api';
import { useSession } from '../auth/use-session';

/** DEMO-4: deletes the guest's account and everything in it now. */
export function EndDemoButton(props: Pick<ComponentProps<typeof Button>, 'variant' | 'size'>) {
  const { forgetLocally } = useSession();
  const [busy, setBusy] = useState(false);

  const end = async () => {
    setBusy(true);
    try {
      await api.account.remove({});
      // The signed-in shell then goes back to the demo's start page.
      forgetLocally();
    } catch {
      toast.error('Couldn’t end the demo. Try again.');
      setBusy(false);
    }
  };

  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button {...props}>End demo</Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogTitle>End the demo?</AlertDialogTitle>
        <AlertDialogDescription>
          Everything you wrote and recorded is deleted now. This cannot be undone.
        </AlertDialogDescription>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep going</AlertDialogCancel>
          <Button variant="destructive" disabled={busy} onClick={() => void end()}>
            {busy ? 'Deleting…' : 'End and delete everything'}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
