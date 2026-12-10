import type {
  CreateUploadRequest,
  DayPageResponse,
  DeviceResponse,
  DiaryListResponse,
  DiaryResponse,
  EntryResponse,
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
      /** Restores a session from the refresh cookie/token. Resolves false when signed out. */
      restore: () => http.refresh(),
      logout: async () => {
        try {
          await http.request<undefined>('POST', '/v1/auth/logout');
        } finally {
          http.clearTokens();
        }
      },
      forgotPassword: (email: string) =>
        http.request<{ status: 'accepted' }>('POST', '/v1/auth/forgot-password', {
          body: { email },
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
    devices: {
      list: () => http.request<{ items: DeviceResponse[] }>('GET', '/v1/devices'),
      revoke: (id: string) => http.request<undefined>('DELETE', `/v1/devices/${id}`),
    },
    diaries: {
      list: () => http.request<DiaryListResponse>('GET', '/v1/diaries'),
      put: (id: string, body: PutDiaryInput) =>
        http.request<DiaryResponse>('PUT', `/v1/diaries/${id}`, { body }),
      patch: (id: string, body: PatchDiaryRequest) =>
        http.request<DiaryResponse>('PATCH', `/v1/diaries/${id}`, { body }),
      archive: (id: string) => http.request<DiaryResponse>('POST', `/v1/diaries/${id}/archive`),
      unarchive: (id: string) => http.request<DiaryResponse>('POST', `/v1/diaries/${id}/unarchive`),
      remove: (id: string) => http.request<undefined>('DELETE', `/v1/diaries/${id}`),
      reorder: (ids: string[]) =>
        http.request<DiaryListResponse>('PUT', '/v1/diaries/reorder', { body: { ids } }),
    },
    entries: {
      get: (id: string) => http.request<EntryResponse>('GET', `/v1/entries/${id}`),
      put: (id: string, body: PutEntryRequest) =>
        http.request<EntryResponse>('PUT', `/v1/entries/${id}`, { body }),
      patch: (id: string, body: PatchEntryRequest) =>
        http.request<EntryResponse>('PATCH', `/v1/entries/${id}`, { body }),
      remove: (id: string) => http.request<undefined>('DELETE', `/v1/entries/${id}`),
    },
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
