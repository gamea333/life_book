'use client';

import { PlusIcon } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { DiaryFormDialog } from './diary-form-dialog';

/** Compact "new diary" action for the sidebar. */
export function NewDiaryButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        className="size-7"
        aria-label="Create diary"
        onClick={() => {
          setOpen(true);
        }}
      >
        <PlusIcon />
      </Button>
      <DiaryFormDialog open={open} onOpenChange={setOpen} />
    </>
  );
}
