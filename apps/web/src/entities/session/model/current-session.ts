import { getCurrentSession, type SessionResponse } from '@pay-tracker/contracts';
import { useQuery } from '@tanstack/react-query';

import {
  clearCsrfToken,
  isApiProblemError,
  setCsrfToken,
  unwrapApiResult,
} from '../../../shared/api';

export const sessionQueryKeys = {
  current: ['auth', 'session'] as const,
};

export async function fetchCurrentSession(): Promise<SessionResponse> {
  try {
    const session = unwrapApiResult(await getCurrentSession());
    setCsrfToken(session.csrfToken);
    return session;
  } catch (error) {
    if (isApiProblemError(error, 'unauthenticated')) {
      clearCsrfToken();
    }

    throw error;
  }
}

export function useCurrentSession() {
  return useQuery({
    queryKey: sessionQueryKeys.current,
    queryFn: fetchCurrentSession,
    refetchOnWindowFocus: true,
  });
}
