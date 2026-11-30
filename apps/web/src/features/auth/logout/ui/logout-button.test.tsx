import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { sessionQueryKeys, storeSession } from '../../../../entities/session';
import {
  createTestQueryClient,
  renderWithProviders,
  requestAt,
  testSession,
} from '../../../../shared/test';
import { LogoutButton } from './logout-button';

describe('LogoutButton', () => {
  it('sends CSRF-authenticated logout and clears client session state', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    const queryClient = createTestQueryClient();
    storeSession(queryClient, testSession);
    renderWithProviders(<LogoutButton />, { queryClient });
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: 'Выйти' }));

    await waitFor(() => expect(queryClient.getQueryData(sessionQueryKeys.current)).toBeUndefined());
    const request = requestAt(fetchMock);
    expect(request.method).toBe('POST');
    expect(request.url).toBe('http://localhost:3000/api/v1/auth/logout');
    expect(request.headers.get('X-CSRF-Token')).toBe('csrf-token-for-test');
  });
});
