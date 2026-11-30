import { getCurrentSession, type SessionResponse } from '@pay-tracker/contracts';

import { clearCsrfToken, setCsrfToken } from './client';
import { isApiProblemError, unwrapApiResult } from './errors';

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
