import type { ReactNode } from 'react';
import { SignedInShell } from '@/modules/auth/signed-in-shell';

export default function AppLayout({ children }: { children: ReactNode }) {
  return <SignedInShell>{children}</SignedInShell>;
}
