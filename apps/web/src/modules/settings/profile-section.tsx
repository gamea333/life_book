'use client';

import { selectableTimezones, type MeResponse } from '@lifebook/shared';
import { useState, type SyntheticEvent } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { useSession } from '../auth/use-session';

const TIMEZONES = selectableTimezones();

/** Name and home timezone; the timezone decides which day an entry belongs to. */
export function ProfileSection({ user }: { user: MeResponse }) {
  const { refreshUser } = useSession();
  const [displayName, setDisplayName] = useState(user.displayName);
  const [timezone, setTimezone] = useState(user.timezone);
  const [busy, setBusy] = useState(false);
  const changed = displayName.trim() !== user.displayName || timezone !== user.timezone;

  const save = async (event: SyntheticEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      await api.me.update({ displayName: displayName.trim(), timezone });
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
      <FormField
        label="Home timezone"
        hint="Decides which day an entry belongs to and when summaries are written. Changing it affects new entries only."
      >
        <select
          className="border-input bg-background h-9 rounded-md border px-3 text-sm"
          value={timezone}
          onChange={(e) => {
            setTimezone(e.target.value);
          }}
        >
          {(TIMEZONES.includes(timezone) ? TIMEZONES : [timezone, ...TIMEZONES]).map((zone) => (
            <option key={zone} value={zone}>
              {zone.replaceAll('_', ' ')}
            </option>
          ))}
        </select>
      </FormField>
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
