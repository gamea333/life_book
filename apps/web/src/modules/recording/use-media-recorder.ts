import type { MediaEntryType } from '@lifebook/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { QueuedFile } from '../uploads/queue-entry';
import { captureErrorMessage, formatDuration, pickRecorderMime } from './capture-rules';
import { useMediaLimits } from './use-media-limits';

export type RecorderStatus =
  'idle' | 'requesting' | 'live' | 'recording' | 'paused' | 'recorded' | 'error';

export interface Recording {
  blob: Blob;
  mime: string;
  url: string;
  durationSeconds: number;
  startedAt: Date;
}

/** A finished recording, ready to be saved as an entry. */
export const recordedFile = (type: MediaEntryType, recording: Recording): QueuedFile => ({
  type,
  label: `${type === 'audio' ? 'Voice note' : 'Video'} · ${formatDuration(recording.durationSeconds)}`,
  file: recording.blob,
  mime: recording.mime,
  durationSeconds: recording.durationSeconds,
  recordedAt: recording.startedAt,
});

const CONSTRAINTS: Record<MediaEntryType, MediaStreamConstraints> = {
  audio: { audio: { echoCancellation: true, noiseSuppression: true } },
  video: {
    audio: { echoCancellation: true, noiseSuppression: true },
    video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
  },
};

/**
 * Microphone or camera recording with MediaRecorder: pause and resume, a running clock that
 * skips pauses, and an automatic stop at the entry type's length limit (ENT-3, ENT-4).
 */
export function useMediaRecorder(type: MediaEntryType) {
  const maxSeconds = useMediaLimits()[type].maxDurationSeconds;
  const [status, setStatus] = useState<RecorderStatus>('idle');
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [recording, setRecording] = useState<Recording | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  // Time recorded before the current stretch, and when the current stretch began.
  const clockRef = useRef({ banked: 0, since: 0 });
  const startedAtRef = useRef(new Date());
  const streamRef = useRef<MediaStream | null>(null);
  const urlRef = useRef<string | null>(null);

  const elapsedNow = () => {
    const { banked, since } = clockRef.current;
    return banked + (since ? performance.now() - since : 0);
  };

  const releaseStream = useCallback(() => {
    for (const track of streamRef.current?.getTracks() ?? []) track.stop();
    streamRef.current = null;
    setStream(null);
  }, []);

  const releaseUrl = () => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
  };

  /** Asks for the device and shows its live feed. Resolves false when that failed. */
  const open = useCallback(async (): Promise<boolean> => {
    if (streamRef.current) return true;
    setError(null);
    if (typeof MediaRecorder === 'undefined' || !('mediaDevices' in navigator)) {
      setError(captureErrorMessage(type, new DOMException('', 'NotSupportedError')));
      setStatus('error');
      return false;
    }
    setStatus('requesting');
    try {
      const media = await navigator.mediaDevices.getUserMedia(CONSTRAINTS[type]);
      streamRef.current = media;
      setStream(media);
      setStatus('live');
      return true;
    } catch (cause) {
      setError(captureErrorMessage(type, cause));
      setStatus('error');
      return false;
    }
  }, [type]);

  const stop = useCallback(() => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state === 'inactive') return;
    recorder.stop();
  }, []);

  const start = useCallback(async () => {
    if (!(await open()) || !streamRef.current) return;
    const mime = pickRecorderMime(type, (m) => MediaRecorder.isTypeSupported(m));
    if (!mime) {
      setError(captureErrorMessage(type, new DOMException('', 'NotSupportedError')));
      setStatus('error');
      return;
    }
    releaseUrl();
    setRecording(null);
    chunksRef.current = [];
    const recorder = new MediaRecorder(streamRef.current, { mimeType: mime });
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunksRef.current.push(event.data);
    };
    recorder.onstop = () => {
      const durationMs = elapsedNow();
      clockRef.current = { banked: durationMs, since: 0 };
      const blobType = recorder.mimeType || mime;
      const blob = new Blob(chunksRef.current, { type: blobType });
      const url = URL.createObjectURL(blob);
      urlRef.current = url;
      setElapsedMs(durationMs);
      setRecording({
        blob,
        mime: blobType,
        url,
        durationSeconds: Math.max(1, Math.round(durationMs / 1000)),
        startedAt: startedAtRef.current,
      });
      setStatus('recorded');
    };
    recorderRef.current = recorder;
    startedAtRef.current = new Date();
    clockRef.current = { banked: 0, since: performance.now() };
    setElapsedMs(0);
    // Small slices keep memory steady and lose little if the tab crashes.
    recorder.start(1000);
    setStatus('recording');
  }, [open, type]);

  const pause = useCallback(() => {
    const recorder = recorderRef.current;
    if (recorder?.state !== 'recording') return;
    recorder.pause();
    clockRef.current = { banked: elapsedNow(), since: 0 };
    setStatus('paused');
  }, []);

  const resume = useCallback(() => {
    const recorder = recorderRef.current;
    if (recorder?.state !== 'paused') return;
    recorder.resume();
    clockRef.current = { ...clockRef.current, since: performance.now() };
    setStatus('recording');
  }, []);

  /** Throws the recording away and goes back to the live feed. */
  const discard = useCallback(() => {
    releaseUrl();
    setRecording(null);
    setElapsedMs(0);
    clockRef.current = { banked: 0, since: 0 };
    setStatus(streamRef.current ? 'live' : 'idle');
  }, []);

  // The clock, and the automatic stop at the length limit.
  useEffect(() => {
    if (status !== 'recording') return;
    const timer = setInterval(() => {
      const now = elapsedNow();
      setElapsedMs(now);
      if (now >= maxSeconds * 1000) stop();
    }, 250);
    return () => {
      clearInterval(timer);
    };
  }, [status, maxSeconds, stop]);

  // Turn the device off when the recorder goes away.
  useEffect(
    () => () => {
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== 'inactive') {
        recorder.onstop = null;
        recorder.stop();
      }
      releaseStream();
      releaseUrl();
    },
    [releaseStream],
  );

  return {
    status,
    stream,
    error,
    elapsedSeconds: elapsedMs / 1000,
    maxSeconds,
    recording,
    open,
    start,
    pause,
    resume,
    stop,
    discard,
    release: releaseStream,
  };
}
