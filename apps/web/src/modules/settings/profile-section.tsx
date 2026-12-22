'use client';

import type { MeResponse } from '@lifebook/shared';
import { useState, type SyntheticEvent } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { useSession } from '../auth/use-session';

/** The user's name. The timezone is always India's; see `APP_TIMEZONE`. */
export function ProfileSection({ user }: { user: MeResponse }) {
  const { refreshUser } = useSession();
  const [displayName, setDisplayName] = useState(user.displayName);
  const [busy, setBusy] = useState(false);
  const changed = displayName.trim() !== user.displayName;

  const save = async (event: SyntheticEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      await api.me.update({ displayName: displayName.trim() });
      await refreshUser();
      toast.success('Profile saved');
    } catch {
      toast.error('Couldn’t save your profile. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void save(e)} className="grid gap-4">
      {user.demoExpiresAt === null && (
        <p className="text-muted-foreground text-sm">Signed in as {user.email}</p>
      )}
      <FormField label="Name">
        <Input
          value={displayName}
          maxLength={80}
          onChange={(e) => {
            setDisplayName(e.target.value);
          }}
        />
      </FormField>
      <p className="text-muted-foreground text-sm">
        Dates and times follow Indian time (IST) wherever you are.
      </p>
      <Button
        type="submit"
        className="justify-self-start"
        disabled={busy || !changed || !displayName.trim()}
      >
        Save profile
      </Button>
    </form>
  );
}
