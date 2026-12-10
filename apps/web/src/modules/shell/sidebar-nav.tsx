import type { DiaryResponse } from '@lifebook/shared';
import { BookOpenIcon, SettingsIcon } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { cn } from '@/lib/class-names';

export interface SidebarNavProps {
  diaries: Pick<DiaryResponse, 'id' | 'name' | 'icon' | 'color' | 'archived'>[] | undefined;
  activeDiaryId?: string | undefined;
  /** E.g. the "new diary" button. */
  action?: ReactNode;
  onNavigate?: () => void;
}

/** Brand, the list of diaries, and settings. */
export function SidebarNav({ diaries, activeDiaryId, action, onNavigate }: SidebarNavProps) {
  const visible = diaries?.filter((d) => !d.archived) ?? [];
  return (
    <nav aria-label="Diaries" className="flex h-full flex-col gap-4 p-3">
      <Link
        href="/diaries"
        onClick={onNavigate}
        className="flex items-center gap-2 px-2 pt-1 text-base font-semibold tracking-tight"
      >
        <BookOpenIcon className="text-primary size-5" aria-hidden />
        Lifebook
      </Link>

      <div className="flex items-center justify-between px-2">
        <span className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
          Diaries
        </span>
        {action}
      </div>

      <ul className="-mt-2 flex flex-1 flex-col gap-0.5 overflow-y-auto">
        {diaries === undefined
          ? [0, 1, 2].map((i) => (
              <li key={i} className="bg-muted mx-2 my-1 h-6 animate-pulse rounded" />
            ))
          : visible.map((diary) => (
              <li key={diary.id}>
                <Link
                  href={`/diaries/${diary.id}`}
                  onClick={onNavigate}
                  aria-current={diary.id === activeDiaryId ? 'page' : undefined}
                  className={cn(
                    'hover:bg-accent flex items-center gap-2 rounded-md px-2 py-1.5 text-sm',
                    diary.id === activeDiaryId && 'bg-accent font-medium',
                  )}
                >
                  <span
                    aria-hidden
                    className="flex size-6 items-center justify-center rounded text-sm"
                    style={{ backgroundColor: `${diary.color ?? '#78716c'}22` }}
                  >
                    {diary.icon ?? '📓'}
                  </span>
                  <span className="truncate">{diary.name}</span>
                </Link>
              </li>
            ))}
        {diaries?.length === 0 && (
          <li className="text-muted-foreground px-2 py-1 text-sm">No diaries yet</li>
        )}
      </ul>

      <Link
        href="/settings/devices"
        onClick={onNavigate}
        className="hover:bg-accent text-muted-foreground flex items-center gap-2 rounded-md px-2 py-1.5 text-sm"
      >
        <SettingsIcon className="size-4" aria-hidden />
        Settings
      </Link>
    </nav>
  );
}
