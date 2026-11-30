import { logout } from '@pay-tracker/contracts';
import { describe, expect, it, vi } from 'vitest';

import { clearCsrfToken, setCsrfToken } from './client';
import './client';

describe('api client transport', () => {
  it('sends cookies and the in-memory CSRF token for cookie-authenticated mutations', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    setCsrfToken('test-csrf-token');

    const result = await logout();

    expect(result.error).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledOnce();
    const request = fetchMock.mock.calls[0]?.[0] as Request;
    expect(request.url).toBe('http://localhost:3000/api/v1/auth/logout');
    expect(request.credentials).toBe('include');
    expect(request.headers.get('X-CSRF-Token')).toBe('test-csrf-token');

    clearCsrfToken();
  });
});
