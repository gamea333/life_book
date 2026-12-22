import type {
  AiQuotaResponse,
  DeleteAccountRequest,
  ExportListResponse,
  ExportResponse,
  ExportTokenResponse,
  LockDiaryRequest,
  PutLockedEntryRequest,
  SettingsResponse,
  UpdateSettingsRequest,
  AskRequest,
  AskResponse,
  ConversationResponse,
  CreateUploadRequest,
  EntryInsightResponse,
  MediaListResponse,
  PlaybackTokenResponse,
  ReanalyzeEntryResponse,
  RegenerateSummaryRequest,
  RegenerateSummaryResponse,
  RetryEntryResponse,
  SampleEntriesResponse,
  SearchQuery,
  SearchResponse,
  SummaryListQuery,
  SummaryListResponse,
  SyncResponse,
  TranscriptResponse,
  UpdateTranscriptRequest,
  DayPageResponse,
  DeviceResponse,
  DiaryListResponse,
  DiaryResponse,
  EntryResponse,
  ForgotPasswordRequest,
  GoogleSignInRequest,
  GuestRequest,
  LoginRequest,
  LoginResponse,
  MeResponse,
  PageListResponse,
  PageRangeQuery,
  PartUrlsRequest,
  PartUrlsResponse,
  PatchDiaryRequest,
  PatchEntryRequest,
  PutDiaryInput,
  PutEntryRequest,
  RegisterRequest,
  UpdateMeRequest,
  UploadResponse,
} from '@lifebook/shared';
import { Transport, type TransportOptions } from './transport';

/** Typed client for the Lifebook API. Request and response types come from `@lifebook/shared`. */
export function createApiClient(options: TransportOptions) {
  const http = new Transport(options);

  return {
    http,
    auth: {
      register: (body: RegisterRequest) =>
        http.request<{ status: 'accepted' }>('POST', '/v1/auth/register', { body, auth: false }),
      verifyEmail: (token: string) =>
        http.request<undefined>('POST', '/v1/auth/verify-email', { body: { token }, auth: false }),
      resendVerification: () =>
        http.request<{ status: 'accepted' }>('POST', '/v1/auth/resend-verification'),
      login: async (body: LoginRequest) => {
        const session = await http.request<LoginResponse>('POST', '/v1/auth/login', {
          body,
          auth: false,
        });
        await http.setTokens(session);
        return session;
      },
      /** AUTH-2: signs in with the code from Google's sign-in page. */
      google: async (body: GoogleSignInRequest) => {
        const session = await http.request<LoginResponse>('POST', '/v1/auth/google', {
          body,
          auth: false,
        });
        await http.setTokens(session);
        return session;
      },
      /** DEMO-1: signs in to a new, empty, temporary account. */
      startGuest: async (body: GuestRequest) => {
        const session = await http.request<LoginResponse>('POST', '/v1/auth/guest', {
          body,
          auth: false,
        });
        await http.setTokens(session);
        return session;
      },
      /** Restores a session from the refresh cookie/token. Resolves false when signed out. */
      restore: () => http.refresh(),
      logout: async () => {
        try {
          await http.request<undefined>('POST', '/v1/auth/logout');
        } finally {
          http.clearTokens();
        }
      },
      forgotPassword: (body: ForgotPasswordRequest) =>
        http.request<{ status: 'accepted' }>('POST', '/v1/auth/forgot-password', {
          body,
          auth: false,
        }),
      resetPassword: (token: string, newPassword: string) =>
        http.request<undefined>('POST', '/v1/auth/reset-password', {
          body: { token, newPassword },
          auth: false,
        }),
    },
    me: {
      get: () => http.request<MeResponse>('GET', '/v1/me'),
      update: (body: UpdateMeRequest) => http.request<MeResponse>('PATCH', '/v1/me', { body }),
    },
    demo: {
      addSamples: () => http.request<SampleEntriesResponse>('POST', '/v1/demo/samples'),
    },
    settings: {
      get: () => http.request<SettingsResponse>('GET', '/v1/settings'),
      update: (body: UpdateSettingsRequest) =>
        http.request<SettingsResponse>('PATCH', '/v1/settings', { body }),
    },
    account: {
      requestExport: () => http.request<ExportResponse>('POST', '/v1/account/export'),
      exports: () => http.request<ExportListResponse>('GET', '/v1/account/exports'),
      exportToken: (id: string) =>
        http.request<ExportTokenResponse>('GET', `/v1/account/exports/${id}/token`),
      /** Address to download an export (the token stands in for the header). */
      exportFileUrl: (id: string, token: string) =>
        new URL(`/v1/account/exports/${id}/file?t=${encodeURIComponent(token)}`, options.baseUrl)
          .href,
      /** Deletes the account; the session ends with it. */
      remove: async (body: DeleteAccountRequest) => {
        await http.request<{ status: 'deleting' }>('POST', '/v1/account/delete', { body });
        http.clearTokens();
      },
    },
    devices: {
      list: () => http.request<{ items: DeviceResponse[] }>('GET', '/v1/devices'),
      revoke: (id: string) => http.request<undefined>('DELETE', `/v1/devices/${id}`),
      /** Phones only: where this device receives notifications; null stops them. */
      setPushToken: (token: string | null) =>
        token === null
          ? http.request<undefined>('DELETE', '/v1/devices/current/push-token')
          : http.request<undefined>('PUT', '/v1/devices/current/push-token', { body: { token } }),
    },
    /** Changes since `cursor`, or everything without one; repeat while `hasMore`. */
    sync: (cursor?: string) =>
      http.request<SyncResponse>('GET', '/v1/sync', cursor ? { query: { cursor } } : {}),
    diaries: {
      list: () => http.request<DiaryListResponse>('GET', '/v1/diaries'),
      put: (id: string, body: PutDiaryInput) =>
        http.request<DiaryResponse>('PUT', `/v1/diaries/${id}`, { body }),
      patch: (id: string, body: PatchDiaryRequest) =>
        http.request<DiaryResponse>('PATCH', `/v1/diaries/${id}`, { body }),
      archive: (id: string) => http.request<DiaryResponse>('POST', `/v1/diaries/${id}/archive`),
      unarchive: (id: string) => http.request<DiaryResponse>('POST', `/v1/diaries/${id}/unarchive`),
      remove: (id: string) => http.request<undefined>('DELETE', `/v1/diaries/${id}`),
      lock: (id: string, body: LockDiaryRequest) =>
        http.request<DiaryResponse>('POST', `/v1/diaries/${id}/lock`, { body }),
      reorder: (ids: string[]) =>
        http.request<DiaryListResponse>('PUT', '/v1/diaries/reorder', { body: { ids } }),
    },
    entries: {
      get: (id: string) => http.request<EntryResponse>('GET', `/v1/entries/${id}`),
      put: (id: string, body: PutEntryRequest) =>
        http.request<EntryResponse>('PUT', `/v1/entries/${id}`, { body }),
      patch: (id: string, body: PatchEntryRequest) =>
        http.request<EntryResponse>('PATCH', `/v1/entries/${id}`, { body }),
      /** An entry of a locked diary, sealed on this device. */
      putLocked: (id: string, body: PutLockedEntryRequest) =>
        http.request<EntryResponse>('PUT', `/v1/entries/${id}/locked`, { body }),
      remove: (id: string) => http.request<undefined>('DELETE', `/v1/entries/${id}`),
      transcript: (id: string) =>
        http.request<TranscriptResponse>('GET', `/v1/entries/${id}/transcript`),
      updateTranscript: (id: string, body: UpdateTranscriptRequest) =>
        http.request<TranscriptResponse>('PATCH', `/v1/entries/${id}/transcript`, { body }),
      insight: (id: string) =>
        http.request<EntryInsightResponse>('GET', `/v1/entries/${id}/insight`),
      retry: (id: string) => http.request<RetryEntryResponse>('POST', `/v1/entries/${id}/retry`),
      reanalyze: (id: string) =>
        http.request<ReanalyzeEntryResponse>('POST', `/v1/entries/${id}/reanalyze`),
      media: (id: string) => http.request<MediaListResponse>('GET', `/v1/entries/${id}/media`),
    },
    media: {
      token: (assetId: string) =>
        http.request<PlaybackTokenResponse>('GET', `/v1/media/${assetId}/token`),
      /** Address for an `<audio>` or `<video>` element (the token stands in for the header). */
      streamUrl: (assetId: string, token: string) =>
        new URL(`/v1/media/${assetId}/stream?t=${encodeURIComponent(token)}`, options.baseUrl).href,
    },
    search: (query: Partial<SearchQuery> & { q: string }, signal?: AbortSignal) =>
      http.request<SearchResponse>('GET', '/v1/search', {
        query: Object.fromEntries(
          Object.entries(query)
            .filter(([, value]) => value !== undefined)
            .map(([key, value]) => [key, Array.isArray(value) ? value.join(',') : String(value)]),
        ),
        signal,
      }),
    ask: {
      ask: (body: AskRequest) => http.request<AskResponse>('POST', '/v1/ask', { body }),
      conversation: (id: string) =>
        http.request<ConversationResponse>('GET', `/v1/conversations/${id}`),
      removeConversation: (id: string) =>
        http.request<undefined>('DELETE', `/v1/conversations/${id}`),
    },
    summaries: {
      list: (query: SummaryListQuery) =>
        http.request<SummaryListResponse>('GET', '/v1/summaries', { query: { ...query } }),
      regenerate: (body: RegenerateSummaryRequest) =>
        http.request<RegenerateSummaryResponse>('POST', '/v1/summaries/regenerate', { body }),
    },
    ai: {
      quota: () => http.request<AiQuotaResponse>('GET', '/v1/ai/quota'),
    },
    /** The signed-in user's live events (Server-Sent Events); read it with readEventStream. */
    events: (signal?: AbortSignal) => http.openStream('/v1/events', signal),
    pages: {
      list: (diaryId: string, range: PageRangeQuery) =>
        http.request<PageListResponse>('GET', `/v1/diaries/${diaryId}/pages`, {
          query: { ...range },
        }),
      get: (diaryId: string, date: string) =>
        http.request<DayPageResponse>('GET', `/v1/diaries/${diaryId}/pages/${date}`),
    },
    uploads: {
      /** Starts an upload, or resumes the one already in progress for the same entry and file. */
      create: (body: CreateUploadRequest, signal?: AbortSignal) =>
        http.request<UploadResponse>('POST', '/v1/uploads', { body, signal }),
      get: (id: string, signal?: AbortSignal) =>
        http.request<UploadResponse>('GET', `/v1/uploads/${id}`, { signal }),
      partUrls: (id: string, body: PartUrlsRequest, signal?: AbortSignal) =>
        http.request<PartUrlsResponse>('POST', `/v1/uploads/${id}/parts`, { body, signal }),
      complete: (id: string, signal?: AbortSignal) =>
        http.request<UploadResponse>('POST', `/v1/uploads/${id}/complete`, { signal }),
      abort: (id: string) => http.request<undefined>('DELETE', `/v1/uploads/${id}`),
    },
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
