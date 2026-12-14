'use client';

import type { ExportResponse, SettingsResponse, UpdateSettingsRequest } from '@lifebook/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

export const settingsKeys = {
  settings: ['settings'] as const,
  exports: ['account', 'exports'] as const,
};

export function useSettings() {
  return useQuery({ queryKey: settingsKeys.settings, queryFn: () => api.settings.get() });
}

export function useUpdateSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateSettingsRequest) => api.settings.update(body),
    // Optimistic, so a switch moves as soon as it is clicked; rolled back if the save fails.
    onMutate: async (body) => {
      await queryClient.cancelQueries({ queryKey: settingsKeys.settings });
      const previous = queryClient.getQueryData<SettingsResponse>(settingsKeys.settings);
      if (previous) queryClient.setQueryData(settingsKeys.settings, { ...previous, ...body });
      return { previous };
    },
    onError: (_err, _body, context) => {
      if (context?.previous) queryClient.setQueryData(settingsKeys.settings, context.previous);
    },
    onSuccess: (settings) => {
      queryClient.setQueryData(settingsKeys.settings, settings);
    },
  });
}

/** Recent exports, newest first. Polls while one is being built, in case a live event is missed. */
export function useExports() {
  return useQuery({
    queryKey: settingsKeys.exports,
    queryFn: () => api.account.exports(),
    refetchInterval: (query) => (query.state.data?.items[0]?.status === 'pending' ? 5_000 : false),
  });
}

export function useRequestExport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.account.requestExport(),
    onSuccess: (created: ExportResponse) => {
      queryClient.setQueryData(
        settingsKeys.exports,
        (list: { items: ExportResponse[] } | undefined) => ({
          items: [created, ...(list?.items.filter((e) => e.id !== created.id) ?? [])],
        }),
      );
    },
  });
}

/** Starts the download of a ready export through a short-lived link. */
export async function downloadExport(id: string): Promise<void> {
  const { token } = await api.account.exportToken(id);
  const link = document.createElement('a');
  link.href = api.account.exportFileUrl(id, token);
  link.rel = 'noopener';
  document.body.append(link);
  link.click();
  link.remove();
}
