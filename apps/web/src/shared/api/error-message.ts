import type { Problem } from '@pay-tracker/contracts';

import { isApiProblemError } from './errors';

export function apiErrorMessage(
  error: unknown,
  fallback: string,
  messages?: Partial<Record<Problem['code'], string>>,
): string {
  if (isApiProblemError(error)) {
    const code = error.problem?.code;
    if (code) {
      const message = messages?.[code];
      if (message) {
        return message;
      }
    }
  }

  return fallback;
}
