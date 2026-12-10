import type { Metadata } from 'next';
import { DiaryTimeline } from '@/modules/pages/diary-timeline';

export const metadata: Metadata = { title: 'Diary' };

export default async function DiaryPage({ params }: { params: Promise<{ diaryId: string }> }) {
  const { diaryId } = await params;
  return <DiaryTimeline key={diaryId} diaryId={diaryId} />;
}
