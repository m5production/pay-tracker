import type { SessionResponse } from '@pay-tracker/contracts';
import type { QueryClient } from '@tanstack/react-query';

import { clearCsrfToken, isApiProblemError, setCsrfToken } from '../../../shared/api';
import { fetchCurrentSession, sessionQueryKeys } from './current-session';

const sessionRefreshPromises = new WeakMap<QueryClient, Promise<SessionResponse>>();

export function storeSession(queryClient: QueryClient, session: SessionResponse): void {
  setCsrfToken(session.csrfToken);
  queryClient.setQueryData(sessionQueryKeys.current, session);
}

export function clearSessionState(queryClient: QueryClient): void {
  clearCsrfToken();
  queryClient.removeQueries({ queryKey: sessionQueryKeys.current });
}

export function refreshSessionState(queryClient: QueryClient): Promise<SessionResponse> {
  const existingRefresh = sessionRefreshPromises.get(queryClient);
  if (existingRefresh) {
    return existingRefresh;
  }

  const refresh = fetchCurrentSession()
    .then((session) => {
      storeSession(queryClient, session);
      return session;
    })
    .catch((error) => {
      if (isApiProblemError(error, 'unauthenticated')) {
        clearSessionState(queryClient);
      }

      throw error;
    })
    .finally(() => {
      sessionRefreshPromises.delete(queryClient);
    });

  sessionRefreshPromises.set(queryClient, refresh);
  return refresh;
}

export async function runWithSessionRecovery<T>(
  queryClient: QueryClient,
  operation: () => Promise<T>,
): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (isApiProblemError(error, 'csrf_token_invalid')) {
      await refreshSessionState(queryClient);
      return operation();
    }

    if (isApiProblemError(error, 'unauthenticated')) {
      try {
        await refreshSessionState(queryClient);
      } catch (sessionError) {
        if (!isApiProblemError(sessionError, 'unauthenticated')) {
          throw sessionError;
        }
      }
    }

    throw error;
  }
}
