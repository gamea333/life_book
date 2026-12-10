import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { UiShowcase } from './ui-showcase';

export const metadata: Metadata = { title: 'UI kit' };

/** Living style guide for the design system (development, and the e2e build for a11y checks). */
export default function DevUiPage() {
  if (process.env.NODE_ENV === 'production' && process.env.NEXT_PUBLIC_DEV_UI !== 'true') {
    notFound();
  }
  return <UiShowcase />;
}
