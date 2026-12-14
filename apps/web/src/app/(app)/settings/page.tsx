import type { Metadata } from 'next';
import { SettingsPage } from '@/modules/settings/settings-page';

export const metadata: Metadata = { title: 'Settings' };

export default function Settings() {
  return <SettingsPage />;
}
