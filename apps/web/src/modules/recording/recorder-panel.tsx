'use client';

import type { MediaEntryType } from '@lifebook/shared';
import { CameraIcon, CircleIcon, MicIcon, PauseIcon, PlayIcon, SquareIcon } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { AudioWaveform } from './audio-waveform';
import { formatDuration } from './capture-rules';
import { useMediaRecorder, type Recording } from './use-media-recorder';

function LivePreview({ stream }: { stream: MediaStream }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (videoRef.current) videoRef.current.srcObject = stream;
  }, [stream]);
  return (
    <video
      ref={videoRef}
      autoPlay
      muted
      playsInline
      aria-label="Camera preview"
      className="aspect-video w-full rounded-lg bg-black object-cover [transform:scaleX(-1)]"
    />
  );
}

interface RecorderPanelProps {
  type: MediaEntryType;
  onSave: (recording: Recording) => void;
  /** Whether there is a recording in progress or not yet saved. */
  onUnsavedChange?: (unsaved: boolean) => void;
  /** Starts recording as soon as it appears, when the user already asked for that. */
  autoStart?: boolean;
}

/** Record a voice note or a video, check it, then keep it as an entry. */
export function RecorderPanel({
  type,
  onSave,
  onUnsavedChange,
  autoStart = false,
}: RecorderPanelProps) {
  const recorder = useMediaRecorder(type);
  const { status, stream, recording, start } = recorder;
  useEffect(() => {
    if (!autoStart) return;
    // Deferred, so a panel that is mounted and dropped at once never opens the microphone.
    const timer = setTimeout(() => void start(), 0);
    return () => {
      clearTimeout(timer);
    };
  }, [autoStart, start]);
  const capturing = status === 'recording' || status === 'paused';
  const unsaved = capturing || status === 'recorded';
  useEffect(() => {
    onUnsavedChange?.(unsaved);
  }, [unsaved, onUnsavedChange]);
  const noun = type === 'audio' ? 'voice note' : 'video';

  return (
    <div className="grid gap-4">
      {recorder.error && <Alert variant="destructive">{recorder.error}</Alert>}

      {type === 'video' && stream && status !== 'recorded' && <LivePreview stream={stream} />}
      {type === 'audio' && stream && capturing && (
        <AudioWaveform stream={stream} active={status === 'recording'} />
      )}
      {recording &&
        (type === 'video' ? (
          <video
            src={recording.url}
            controls
            playsInline
            aria-label="Recorded video"
            className="aspect-video w-full rounded-lg bg-black"
          />
        ) : (
          <audio src={recording.url} controls aria-label="Recorded voice note" className="w-full" />
        ))}

      {(capturing || recording) && (
        <p
          role="timer"
          aria-label="Recording length"
          className="text-center font-mono text-2xl tabular-nums"
        >
          {formatDuration(recorder.elapsedSeconds)}
          <span className="text-muted-foreground text-sm">
            {' '}
            / {formatDuration(recorder.maxSeconds)}
          </span>
        </p>
      )}
      {status === 'paused' && <p className="text-muted-foreground text-center text-sm">Paused</p>}

      <div className="flex flex-wrap justify-center gap-2">
        {type === 'video' && (status === 'idle' || status === 'error') && (
          <Button variant="outline" onClick={() => void recorder.open()}>
            <CameraIcon /> Turn on camera
          </Button>
        )}
        {(status === 'live' || (type === 'audio' && (status === 'idle' || status === 'error'))) && (
          <Button onClick={() => void recorder.start()}>
            {type === 'audio' ? <MicIcon /> : <CircleIcon className="fill-current" />} Start
            recording
          </Button>
        )}
        {status === 'requesting' && (
          <p className="text-muted-foreground text-sm">
            Waiting for permission to use your {type === 'audio' ? 'microphone' : 'camera'}…
          </p>
        )}
        {status === 'recording' && (
          <Button variant="outline" onClick={recorder.pause}>
            <PauseIcon /> Pause
          </Button>
        )}
        {status === 'paused' && (
          <Button variant="outline" onClick={recorder.resume}>
            <PlayIcon /> Resume
          </Button>
        )}
        {capturing && (
          <Button onClick={recorder.stop}>
            <SquareIcon className="fill-current" /> Stop
          </Button>
        )}
        {recording && (
          <>
            <Button variant="outline" onClick={recorder.discard}>
              Record again
            </Button>
            <Button
              onClick={() => {
                recorder.release();
                onUnsavedChange?.(false);
                onSave(recording);
              }}
            >
              Save {noun}
            </Button>
          </>
        )}
      </div>
      {capturing && (
        <p className="text-muted-foreground text-center text-xs">
          Recording stops by itself at {formatDuration(recorder.maxSeconds)}.
        </p>
      )}
    </div>
  );
}
