'use client';

import type { MediaEntryType } from '@lifebook/shared';
import { FileAudioIcon, MicIcon, VideoIcon } from 'lucide-react';
import { Tabs } from 'radix-ui';
import { useRef } from 'react';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { uploadManager } from '../uploads/upload-manager';
import { formatDuration } from './capture-rules';
import { MediaFilePicker, type PickedFile } from './media-file-picker';
import { RecorderPanel } from './recorder-panel';
import type { Recording } from './use-media-recorder';

export type CaptureMode = 'voice' | 'video' | 'file';

interface CaptureDialogProps {
  diaryId: string;
  entryDate: string;
  mode: CaptureMode | null;
  onModeChange: (mode: CaptureMode | null) => void;
}

const tabClass =
  'text-muted-foreground data-[state=active]:bg-background data-[state=active]:text-foreground inline-flex flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium data-[state=active]:shadow-sm [&_svg]:size-4';

/** Record a voice note or video, or pick a file, and queue it for upload to this page. */
export function CaptureDialog({ diaryId, entryDate, mode, onModeChange }: CaptureDialogProps) {
  const unsavedRef = useRef(false);
  const trackUnsaved = (unsaved: boolean) => {
    unsavedRef.current = unsaved;
  };
  /** Leaving (closing, or switching tab) drops an unsaved recording, so ask first. */
  const mayLeave = () =>
    !unsavedRef.current || window.confirm('Discard this recording? It hasn’t been saved.');

  const queue = async (input: {
    type: MediaEntryType;
    label: string;
    file: Blob;
    mime: string;
    durationSeconds: number | undefined;
    recordedAt: Date;
  }) => {
    try {
      await uploadManager.add({
        entryId: crypto.randomUUID(),
        diaryId,
        entryDate,
        type: input.type,
        recordedAt: input.recordedAt.toISOString(),
        tzOffsetMinutes: -input.recordedAt.getTimezoneOffset(),
        label: input.label,
        mime: input.mime,
        durationSeconds: input.durationSeconds,
        file: input.file,
      });
      onModeChange(null);
    } catch {
      toast.error('Couldn’t keep that recording on this device. Check free space and try again.');
    }
  };

  const saveRecording = (type: MediaEntryType) => (recording: Recording) => {
    void queue({
      type,
      label: `${type === 'audio' ? 'Voice note' : 'Video'} · ${formatDuration(recording.durationSeconds)}`,
      file: recording.blob,
      mime: recording.mime,
      durationSeconds: recording.durationSeconds,
      recordedAt: recording.startedAt,
    });
  };

  const saveFile = (picked: PickedFile) => {
    void queue({
      type: picked.type,
      label: picked.file.name,
      file: picked.file,
      mime: picked.mime,
      durationSeconds: picked.durationSeconds,
      recordedAt: new Date(),
    });
  };

  return (
    <Dialog
      open={mode !== null}
      onOpenChange={(open) => {
        if (!open && mayLeave()) {
          unsavedRef.current = false;
          onModeChange(null);
        }
      }}
    >
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Add a voice or video entry</DialogTitle>
          <DialogDescription>
            It uploads in the background, so you can keep writing or move to another page.
          </DialogDescription>
        </DialogHeader>
        <Tabs.Root
          value={mode ?? 'voice'}
          onValueChange={(value) => {
            if (!mayLeave()) return;
            unsavedRef.current = false;
            onModeChange(value as CaptureMode);
          }}
          className="grid gap-4"
        >
          <Tabs.List aria-label="How to add it" className="bg-muted flex gap-1 rounded-lg p-1">
            <Tabs.Trigger value="voice" className={tabClass}>
              <MicIcon aria-hidden /> Voice
            </Tabs.Trigger>
            <Tabs.Trigger value="video" className={tabClass}>
              <VideoIcon aria-hidden /> Video
            </Tabs.Trigger>
            <Tabs.Trigger value="file" className={tabClass}>
              <FileAudioIcon aria-hidden /> Upload file
            </Tabs.Trigger>
          </Tabs.List>
          {/* Unmounting a tab turns its microphone or camera off. */}
          <Tabs.Content value="voice">
            <RecorderPanel
              type="audio"
              onSave={saveRecording('audio')}
              onUnsavedChange={trackUnsaved}
            />
          </Tabs.Content>
          <Tabs.Content value="video">
            <RecorderPanel
              type="video"
              onSave={saveRecording('video')}
              onUnsavedChange={trackUnsaved}
            />
          </Tabs.Content>
          <Tabs.Content value="file">
            <MediaFilePicker onPick={saveFile} />
          </Tabs.Content>
        </Tabs.Root>
      </DialogContent>
    </Dialog>
  );
}
