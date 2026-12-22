'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { useSession } from '../auth/use-session';
import { EndDemoButton } from '../guest/end-demo-button';
import { useIsGuest } from '../guest/use-is-guest';
import { AiSection } from './ai-section';
import { DeleteAccountSection } from './delete-account-section';
import { ExportSection } from './export-section';
import { ProfileSection } from './profile-section';
import { UsageSection } from './usage-section';

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="bg-card grid gap-4 rounded-xl border p-5">
      <h2 id={id} className="text-lg font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** Account settings: profile, AI and privacy, usage, devices, export and deletion. */
export function SettingsPage() {
  const { session } = useSession();
  const guest = useIsGuest();
  return (
    <div className="mx-auto grid max-w-2xl gap-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
      </header>
      <Section id="settings-profile" title="Profile">
        {session.status === 'authenticated' ? (
          <ProfileSection user={session.user} />
        ) : (
          <Skeleton className="h-32 w-full" />
        )}
      </Section>
      <Section id="settings-ai" title="AI and privacy">
        <AiSection />
      </Section>
      <Section id="settings-usage" title="Today’s AI allowance">
        <UsageSection />
      </Section>
      {!guest && (
        <Section id="settings-devices" title="Devices">
          <p className="text-muted-foreground text-sm">
            See where you are signed in and sign out devices you no longer use.{' '}
            <Link href="/settings/devices" className="underline underline-offset-4">
              Manage devices
            </Link>
          </p>
        </Section>
      )}
      <Section id="settings-export" title="Your data">
        <ExportSection />
      </Section>
      {guest ? (
        <Section id="settings-delete" title="End the demo">
          <p className="text-muted-foreground text-sm">
            Deletes your demo and everything in it now, instead of after a day.
          </p>
          <div>
            <EndDemoButton variant="destructive" />
          </div>
        </Section>
      ) : (
        <Section id="settings-delete" title="Delete account">
          <DeleteAccountSection />
        </Section>
      )}
    </div>
  );
}
