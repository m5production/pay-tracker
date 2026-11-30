import type { SessionResponse } from '@pay-tracker/contracts';
import type { QueryClient } from '@tanstack/react-query';

import { clearCsrfToken, isApiProblemError, setCsrfToken } from '../../../shared/api';
import { fetchCurrentSession, sessionQueryKeys } from './current-session';

export function storeSession(queryClient: QueryClient, session: SessionResponse): void {
  setCsrfToken(session.csrfToken);
  queryClient.setQueryData(sessionQueryKeys.current, session);
}

export function clearSessionState(queryClient: QueryClient): void {
  clearCsrfToken();
  queryClient.removeQueries({ queryKey: sessionQueryKeys.current });
}

export function recoverSessionStateAfterAuthError(queryClient: QueryClient, error: unknown): void {
  if (
    !isApiProblemError(error, 'unauthenticated') &&
    !isApiProblemError(error, 'csrf_token_invalid')
  ) {
    return;
  }

  void fetchCurrentSession()
    .then((session) => storeSession(queryClient, session))
    .catch((sessionError) => {
      if (isApiProblemError(sessionError, 'unauthenticated')) {
        clearSessionState(queryClient);
      }
    });
}
