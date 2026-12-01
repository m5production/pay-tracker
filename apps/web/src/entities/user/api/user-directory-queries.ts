import { listUserDirectory } from '@pay-tracker/contracts';
import { useQuery } from '@tanstack/react-query';

import { unwrapApiResult } from '../../../shared/api';

export const userDirectoryQueryKeys = {
  all: ['users', 'directory'] as const,
  search: (query: string) => [...userDirectoryQueryKeys.all, query] as const,
};

export function useUserDirectory(query: string, enabled: boolean) {
  return useQuery({
    queryKey: userDirectoryQueryKeys.search(query),
    queryFn: async () =>
      unwrapApiResult(
        await listUserDirectory({ query: query.trim().length > 0 ? { query: query.trim() } : {} }),
      ),
    enabled,
    placeholderData: (previous) => previous,
  });
}
