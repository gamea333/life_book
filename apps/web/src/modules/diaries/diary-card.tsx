'use client';

import type { DiaryResponse } from '@lifebook/shared';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  GripVerticalIcon,
  MoreHorizontalIcon,
  PencilIcon,
  SparklesIcon,
  Trash2Icon,
} from 'lucide-react';
import Link from 'next/link';
import { Paper } from '@/components/paper/paper';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/class-names';

export interface DiaryCardActions {
  onEdit: (diary: DiaryResponse) => void;
  onArchive: (diary: DiaryResponse, archived: boolean) => void;
  onDelete: (diary: DiaryResponse) => void;
}

interface DiaryCardProps extends DiaryCardActions {
  diary: DiaryResponse;
  /** Archived diaries are not reorderable. */
  sortable?: boolean;
}

export function DiaryCard({
  diary,
  sortable = false,
  onEdit,
  onArchive,
  onDelete,
}: DiaryCardProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: diary.id, disabled: !sortable });

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn('group relative', isDragging && 'z-10 opacity-80')}
    >
      <Paper theme={{ ...diary.theme, lines: 'blank' }} className="overflow-hidden !p-0">
        <div className="h-1.5" style={{ backgroundColor: diary.color ?? '#57534e' }} aria-hidden />
        <div className="flex items-start gap-3 p-4">
          <span aria-hidden className="text-2xl leading-none">
            {diary.icon ?? '📓'}
          </span>
          <div className="min-w-0 flex-1">
            <Link
              href={`/diaries/${diary.id}`}
              className="block truncate font-sans text-base font-semibold after:absolute after:inset-0 hover:underline"
            >
              {diary.name}
            </Link>
            <p className="text-paper-ink/70 flex items-center gap-1 font-sans text-xs">
              {diary.aiEnabled ? (
                <>
                  <SparklesIcon className="size-3" aria-hidden /> AI on
                </>
              ) : (
                'AI off'
              )}
            </p>
          </div>
          <div className="relative z-10 flex items-center font-sans">
            {sortable && (
              <Button
                ref={setActivatorNodeRef}
                variant="ghost"
                size="icon"
                className="cursor-grab touch-none text-current"
                aria-label={`Reorder ${diary.name}`}
                {...attributes}
                {...listeners}
              >
                <GripVerticalIcon />
              </Button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-current"
                  aria-label={`Actions for ${diary.name}`}
                >
                  <MoreHorizontalIcon />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  onSelect={() => {
                    onEdit(diary);
                  }}
                >
                  <PencilIcon aria-hidden /> Edit
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => {
                    onArchive(diary, !diary.archived);
                  }}
                >
                  {diary.archived ? (
                    <>
                      <ArchiveRestoreIcon aria-hidden /> Unarchive
                    </>
                  ) : (
                    <>
                      <ArchiveIcon aria-hidden /> Archive
                    </>
                  )}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={() => {
                    onDelete(diary);
                  }}
                >
                  <Trash2Icon aria-hidden /> Delete
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </Paper>
    </li>
  );
}
