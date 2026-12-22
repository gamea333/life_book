'use client';

import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  arrayMove,
  rectSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
} from '@dnd-kit/sortable';
import type { DiaryResponse } from '@lifebook/shared';
import { BookPlusIcon, PlusIcon } from 'lucide-react';
import { useState } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { DiaryCard, type DiaryCardActions } from './diary-card';
import { DiaryFormDialog } from './diary-form-dialog';
import { QuickCapture } from '../quick-capture/quick-capture';
import { useDeleteDiary, useDiaries, useReorderDiaries, useSetArchived } from './diary-queries';

export function DiariesDashboard() {
  const { data: diaries, isPending, isError, refetch } = useDiaries();
  const reorder = useReorderDiaries();
  const setArchived = useSetArchived();
  const remove = useDeleteDiary();

  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<DiaryResponse | undefined>();
  const [deleting, setDeleting] = useState<DiaryResponse | undefined>();
  const [showArchived, setShowArchived] = useState(false);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const active = diaries?.filter((d) => !d.archived) ?? [];
  const archived = diaries?.filter((d) => d.archived) ?? [];

  const actions: DiaryCardActions = {
    onEdit: setEditing,
    onArchive: (diary, value) => {
      setArchived.mutate({ id: diary.id, archived: value });
    },
    onDelete: setDeleting,
  };

  const onDragEnd = ({ active: dragged, over }: DragEndEvent) => {
    if (!over || dragged.id === over.id) return;
    const ids = active.map((d) => d.id);
    const from = ids.indexOf(String(dragged.id));
    const to = ids.indexOf(String(over.id));
    reorder.mutate(arrayMove(ids, from, to));
  };

  return (
    <div className="mx-auto grid max-w-5xl gap-6">
      <QuickCapture diaries={active} />
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">Your diaries</h2>
          <p className="text-muted-foreground text-sm">One for each part of your life.</p>
        </div>
        <Button
          onClick={() => {
            setCreating(true);
          }}
        >
          <PlusIcon aria-hidden /> New diary
        </Button>
      </header>

      {isPending ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
      ) : isError ? (
        <div role="alert" className="grid justify-items-start gap-2">
          <p>Could not load your diaries.</p>
          <Button variant="outline" onClick={() => void refetch()}>
            Try again
          </Button>
        </div>
      ) : active.length === 0 ? (
        <div className="grid justify-items-center gap-3 rounded-xl border border-dashed p-10 text-center">
          <BookPlusIcon className="text-primary size-10" aria-hidden />
          <h3 className="text-lg font-semibold">Start your first diary</h3>
          <p className="text-muted-foreground max-w-sm text-sm">
            Keep a personal journal, a gym log, a travel book or a startup diary. Each one has its
            own look and its own AI settings.
          </p>
          <Button
            onClick={() => {
              setCreating(true);
            }}
          >
            Create a diary
          </Button>
        </div>
      ) : (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={active.map((d) => d.id)} strategy={rectSortingStrategy}>
            <ul aria-label="Diaries" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {active.map((diary) => (
                <DiaryCard key={diary.id} diary={diary} sortable {...actions} />
              ))}
            </ul>
          </SortableContext>
        </DndContext>
      )}

      {archived.length > 0 && (
        <section className="grid gap-3">
          <Button
            variant="ghost"
            className="justify-self-start"
            aria-expanded={showArchived}
            onClick={() => {
              setShowArchived((v) => !v);
            }}
          >
            Archived ({archived.length})
          </Button>
          {showArchived && (
            <ul
              aria-label="Archived diaries"
              className="grid gap-4 opacity-80 sm:grid-cols-2 lg:grid-cols-3"
            >
              {archived.map((diary) => (
                <DiaryCard key={diary.id} diary={diary} {...actions} />
              ))}
            </ul>
          )}
        </section>
      )}

      <DiaryFormDialog open={creating} onOpenChange={setCreating} />
      <DiaryFormDialog
        open={editing !== undefined}
        onOpenChange={(open) => {
          if (!open) setEditing(undefined);
        }}
        {...(editing && { diary: editing })}
      />
      <AlertDialog
        open={deleting !== undefined}
        onOpenChange={(open) => {
          if (!open) setDeleting(undefined);
        }}
      >
        <AlertDialogContent>
          <AlertDialogTitle>Delete “{deleting?.name}”?</AlertDialogTitle>
          <AlertDialogDescription>
            The diary and all of its entries will be removed. This cannot be undone from the app.
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (deleting) remove.mutate(deleting.id);
              }}
            >
              Delete diary
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
