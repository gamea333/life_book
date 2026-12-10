import type { Metadata } from 'next';
import { DevicesList } from '@/modules/settings/devices-list';

export const metadata: Metadata = { title: 'Devices' };

export default function DevicesPage() {
  return (
    <div className="mx-auto grid max-w-2xl gap-4">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Devices</h1>
        <p className="text-muted-foreground">
          Browsers and apps signed in to your account. Signing one out takes effect immediately.
        </p>
      </header>
      <DevicesList />
    </div>
  );
}
