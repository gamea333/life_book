import { useQuery } from '@tanstack/react-query';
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
