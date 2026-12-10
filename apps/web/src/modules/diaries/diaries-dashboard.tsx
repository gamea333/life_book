'use client';

import Link from 'next/link';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useDiaries } from './diary-queries';

export function DiariesDashboard() {
  const { data: diaries, isPending } = useDiaries();
  return (
    <div className="mx-auto grid max-w-5xl gap-6">
      <h1 className="text-2xl font-semibold tracking-tight">Your diaries</h1>
      {isPending ? (
        <Skeleton className="h-28 w-full" />
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {diaries?.map((diary) => (
            <li key={diary.id}>
              <Card className="p-5">
                <Link href={`/diaries/${diary.id}`} className="font-medium hover:underline">
                  {diary.icon} {diary.name}
                </Link>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
