import { isApiError } from '@lifebook/api-client';
import type { DiaryResponse, PatchDiaryRequest, PutDiaryInput } from '@lifebook/shared';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '@/lib/api';

export const diaryKeys = {
  all: ['diaries'] as const,
};

export function useDiaries() {
  return useQuery({
    queryKey: diaryKeys.all,
    queryFn: async () => (await api.diaries.list()).items,
  });
}

type DiaryList = DiaryResponse[];

/**
 * Optimistic update for the diaries list: applies `change` to the cache at once, rolls back if
 * the request fails, and re-syncs with the server either way.
 */
function useOptimisticDiaryMutation<TVariables, TResult>({
  mutationFn,
  change,
  errorMessage,
}: {
  mutationFn: (variables: TVariables) => Promise<TResult>;
  change: (list: DiaryList, variables: TVariables) => DiaryList;
  errorMessage: string;
}) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onMutate: async (variables) => {
      await queryClient.cancelQueries({ queryKey: diaryKeys.all });
      const previous = queryClient.getQueryData<DiaryList>(diaryKeys.all);
      if (previous) queryClient.setQueryData(diaryKeys.all, change(previous, variables));
      return { previous };
    },
    onError: (error, _variables, context) => {
      if (context?.previous) queryClient.setQueryData(diaryKeys.all, context.previous);
      toast.error(
        isApiError(error, 'VERSION_CONFLICT')
          ? 'This diary was changed on another device. Showing the latest version.'
          : errorMessage,
      );
    },
    onSettled: () => invalidate(queryClient),
  });
}

const invalidate = (queryClient: QueryClient) =>
  queryClient.invalidateQueries({ queryKey: diaryKeys.all });

const replace = (list: DiaryList, id: string, patch: Partial<DiaryResponse>) =>
  list.map((d) => (d.id === id ? { ...d, ...patch } : d));

export interface CreateDiaryVariables {
  id: string;
  body: PutDiaryInput;
}

export function useCreateDiary() {
  return useOptimisticDiaryMutation({
    mutationFn: ({ id, body }: CreateDiaryVariables) => api.diaries.put(id, body),
    change: (list, { id, body }) => {
      const now = new Date().toISOString();
      const placeholder: DiaryResponse = {
        id,
        name: body.name,
        template: body.template ?? 'custom',
        icon: body.icon ?? null,
        color: body.color ?? null,
        theme: body.theme ?? {},
        sortOrder: Math.max(-1, ...list.map((d) => d.sortOrder)) + 1,
        aiEnabled: body.aiEnabled ?? true,
        locked: false,
        lock: null,
        archived: false,
        archivedAt: null,
        version: 1,
        createdAt: now,
        updatedAt: now,
      };
      return [...list, placeholder];
    },
    errorMessage: 'Could not create the diary.',
  });
}

export function useUpdateDiary() {
  return useOptimisticDiaryMutation({
    mutationFn: ({ id, body }: { id: string; body: PatchDiaryRequest }) =>
      api.diaries.patch(id, body),
    change: (list, { id, body: { version: _version, ...fields } }) => replace(list, id, fields),
    errorMessage: 'Could not save your changes.',
  });
}

export function useSetArchived() {
  return useOptimisticDiaryMutation({
    mutationFn: ({ id, archived }: { id: string; archived: boolean }) =>
      archived ? api.diaries.archive(id) : api.diaries.unarchive(id),
    change: (list, { id, archived }) =>
      replace(list, id, { archived, archivedAt: archived ? new Date().toISOString() : null }),
    errorMessage: 'Could not update the diary.',
  });
}

export function useDeleteDiary() {
  return useOptimisticDiaryMutation({
    mutationFn: (id: string) => api.diaries.remove(id),
    change: (list, id) => list.filter((d) => d.id !== id),
    errorMessage: 'Could not delete the diary.',
  });
}

export function useReorderDiaries() {
  return useOptimisticDiaryMutation({
    mutationFn: (ids: string[]) => api.diaries.reorder(ids),
    change: (list, ids) => {
      const order = new Map(ids.map((id, index) => [id, index]));
      return list
        .map((d) => ({ ...d, sortOrder: order.get(d.id) ?? d.sortOrder }))
        .sort((a, b) => a.sortOrder - b.sortOrder);
    },
    errorMessage: 'Could not save the new order.',
  });
}
