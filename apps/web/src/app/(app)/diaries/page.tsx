import type { Metadata } from 'next';
import { DiariesDashboard } from '@/modules/diaries/diaries-dashboard';

export const metadata: Metadata = { title: 'Diaries' };

export default function DiariesPage() {
  return <DiariesDashboard />;
}
