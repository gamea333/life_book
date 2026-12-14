import type { Metadata } from 'next';
import { WeeklySummaries } from '@/modules/summaries/weekly-summaries';

export const metadata: Metadata = { title: 'Weekly summaries' };

export default async function WeeklyPage({ params }: { params: Promise<{ diaryId: string }> }) {
  const { diaryId } = await params;
  return <WeeklySummaries key={diaryId} diaryId={diaryId} />;
}
