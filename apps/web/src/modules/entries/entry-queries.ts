import type {
  EntryResponse,
  MediaAssetResponse,
  PipelineStep,
  UpdateTranscriptRequest,
} from '@lifebook/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { pageKeys } from '../pages/page-queries';

export const entryKeys = {
  all: (entryId: string) => ['entry', entryId] as const,
  transcript: (entryId: string) => ['entry', entryId, 'transcript'] as const,
  insight: (entryId: string) => ['entry', entryId, 'insight'] as const,
  media: (entryId: string) => ['entry', entryId, 'media'] as const,
  playback: (assetId: string) => ['playback-token', assetId] as const,
};
export const quotaKey = ['ai-quota'] as const;

/** A voice or video entry: it plays, and has a transcript. */
export const isRecording = (entry: Pick<EntryResponse, 'type'>) =>
  entry.type === 'audio' || entry.type === 'video';

/** Polling for a fresh insight stops after this many checks (about two minutes). */
const INSIGHT_POLLS = 30;

export function useTranscript(entry: EntryResponse) {
  const hasSpeech =
    isRecording(entry) && ['ANALYZING', 'EMBEDDING', 'READY'].includes(entry.status);
  return useQuery({
    queryKey: entryKeys.transcript(entry.id),
    queryFn: () => api.entries.transcript(entry.id),
    enabled: hasSpeech,
    retry: false,
  });
}

/**
 * The entry's insight. While it is stale (a new analysis is coming) it is checked every few
 * seconds, because text entries announce no status change when their analysis finishes.
 */
export function useInsight(entryId: string) {
  return useQuery({
    queryKey: entryKeys.insight(entryId),
    queryFn: () => api.entries.insight(entryId),
    refetchInterval: (query) =>
      query.state.data?.stale && query.state.dataUpdateCount < INSIGHT_POLLS ? 4_000 : false,
  });
}

/** The file to play or show: the 720p video, the normalised audio, or the photo. */
export function pickPlayable(assets: MediaAssetResponse[]): MediaAssetResponse | undefined {
  return (
    assets.find((a) => a.kind === 'video_720p') ??
    assets.find((a) => a.kind === 'audio_normalized') ??
    assets.find((a) => a.kind === 'audio_stt') ??
    assets.find((a) => a.kind === 'photo')
  );
}

export function useEntryMedia(entry: EntryResponse) {
  const playable =
    entry.type !== 'text' &&
    !['DRAFT', 'UPLOADING', 'UPLOADED', 'PROCESSING_MEDIA'].includes(entry.status);
  return useQuery({
    queryKey: entryKeys.media(entry.id),
    queryFn: async () => (await api.entries.media(entry.id)).items,
    enabled: playable,
  });
}

/**
 * Playback tokens last five minutes. The player asks for a new one when a request with the old
 * one fails, so a token is never refreshed in the middle of playing.
 */
export function usePlaybackToken(assetId: string | undefined) {
  return useQuery({
    queryKey: entryKeys.playback(assetId ?? ''),
    queryFn: () => api.media.token(assetId ?? ''),
    enabled: assetId !== undefined,
    staleTime: 4 * 60_000,
    refetchOnWindowFocus: false,
  });
}

export function useAiQuota() {
  return useQuery({ queryKey: quotaKey, queryFn: () => api.ai.quota(), staleTime: 30_000 });
}

/** Puts a changed entry into its cached day page. */
function storeEntry(
  queryClient: ReturnType<typeof useQueryClient>,
  entry: Pick<EntryResponse, 'id' | 'diaryId' | 'entryDate'>,
  patch: Partial<EntryResponse>,
) {
  queryClient.setQueryData(
    pageKeys.day(entry.diaryId, entry.entryDate),
    (page: { entries: EntryResponse[] } | undefined) =>
      page && {
        ...page,
        entries: page.entries.map((e) => (e.id === entry.id ? { ...e, ...patch } : e)),
      },
  );
}

const STATUS_AT_STEP: Record<PipelineStep, EntryResponse['status']> = {
  process_media: 'UPLOADED',
  transcribe: 'TRANSCRIBING',
  analyze_entry: 'ANALYZING',
  embed_entry: 'EMBEDDING',
};

export function useRetryEntry(entry: EntryResponse) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.entries.retry(entry.id),
    onSuccess: ({ step }) => {
      // Live events take it from here; this shows the retry at once.
      storeEntry(queryClient, entry, { status: STATUS_AT_STEP[step], failureCode: null });
      void queryClient.invalidateQueries({
        queryKey: pageKeys.day(entry.diaryId, entry.entryDate),
      });
    },
  });
}

export function useReanalyzeEntry(entry: EntryResponse) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.entries.reanalyze(entry.id),
    onSuccess: () => {
      if (isRecording(entry)) storeEntry(queryClient, entry, { status: 'ANALYZING' });
      void queryClient.invalidateQueries({ queryKey: entryKeys.insight(entry.id) });
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: quotaKey });
    },
  });
}

export function useSaveTranscript(entryId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateTranscriptRequest) => api.entries.updateTranscript(entryId, body),
    onSuccess: (transcript) => {
      queryClient.setQueryData(entryKeys.transcript(entryId), transcript);
      // A corrected transcript leaves the insight stale until it is re-analysed.
      void queryClient.invalidateQueries({ queryKey: entryKeys.insight(entryId) });
    },
  });
}
