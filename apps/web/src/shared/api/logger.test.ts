import { describe, expect, it, vi } from 'vitest';

import { ApiProblemError } from './errors';
import { logApiError } from './logger';

describe('logApiError', () => {
  it('does not log expected client problems', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    logApiError(
      new ApiProblemError(
        {
          type: 'about:blank',
          title: 'Forbidden',
          status: 403,
          code: 'forbidden',
          detail: 'sensitive detail must not be logged',
        },
        403,
      ),
    );

    expect(consoleError).not.toHaveBeenCalled();
  });

  it('logs server failures without problem details or request payload', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    logApiError(
      new ApiProblemError(
        {
          type: 'about:blank',
          title: 'Internal Server Error',
          status: 500,
          code: 'internal_error',
          detail: 'sensitive detail must not be logged',
        },
        500,
      ),
    );

    expect(consoleError).toHaveBeenCalledWith('[api] request failed', {
      code: 'internal_error',
      status: 500,
    });
  });
});
