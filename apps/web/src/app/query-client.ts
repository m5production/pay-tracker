import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';

import { isApiProblemError, logApiError } from '../shared/api';

export function createAppQueryClient(): QueryClient {
  return new QueryClient({
    queryCache: new QueryCache({
      onError: logApiError,
    }),
    mutationCache: new MutationCache({
      onError: logApiError,
    }),
    defaultOptions: {
      queries: {
        retry: (failureCount, error) => {
          if (isApiProblemError(error)) {
            return error.status !== undefined && error.status >= 500 && failureCount < 1;
          }

          return failureCount < 2;
        },
        refetchOnWindowFocus: false,
        staleTime: 30_000,
      },
      mutations: {
        retry: false,
      },
    },
  });
}
