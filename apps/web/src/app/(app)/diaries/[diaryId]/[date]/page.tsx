import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { isLocalDate } from '@/modules/pages/local-dates';
import { DayPageView } from '@/modules/pages/day-page-view';

export const metadata: Metadata = { title: 'Day page' };

export default async function DayPageRoute({
  params,
}: {
  params: Promise<{ diaryId: string; date: string }>;
}) {
  const { diaryId, date } = await params;
  if (!isLocalDate(date)) notFound();
  return <DayPageView key={diaryId} diaryId={diaryId} initialDate={date} />;
}
