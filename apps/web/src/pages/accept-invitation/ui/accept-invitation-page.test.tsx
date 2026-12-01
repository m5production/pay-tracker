import { logout } from '@pay-tracker/contracts';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { sessionQueryKeys } from '../../../entities/session';
import {
  jsonResponse,
  problemResponse,
  renderWithProviders,
  requestAt,
  testSession,
} from '../../../shared/test';
import { AcceptInvitationPage } from './accept-invitation-page';

describe('AcceptInvitationPage', () => {
  it('shows an invalid-link state when token is missing', () => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);
    renderWithProviders(<AcceptInvitationPage />);

    expect(screen.getByText('Некорректная ссылка')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('accepts an invitation, stores the session and enables CSRF-authenticated mutations', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const request = input as Request;
      if (request.url.endsWith('/auth/invitations/accept')) {
        return jsonResponse(testSession);
      }
      return new Response(null, { status: 204 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const { queryClient } = renderWithProviders(<AcceptInvitationPage />, {
      initialEntries: ['/?token=invitation-token'],
    });
    const user = userEvent.setup();

    await user.type(screen.getByLabelText(/^Отображаемое имя/), 'Иван Иванов');
    await user.type(screen.getByLabelText(/^Пароль/), 'password-123');
    await user.type(screen.getByLabelText(/^Повторите пароль/), 'password-123');
    await user.click(screen.getByRole('button', { name: 'Создать аккаунт' }));

    await waitFor(() =>
      expect(queryClient.getQueryData(sessionQueryKeys.current)).toEqual(testSession),
    );
    expect(await requestAt(fetchMock).json()).toEqual({
      token: 'invitation-token',
      displayName: 'Иван Иванов',
      password: 'password-123',
    });

    await logout();

    expect(requestAt(fetchMock, 1).headers.get('X-CSRF-Token')).toBe('csrf-token-for-test');
  });

  it('maps an invalid invitation token machine code to a friendly error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => problemResponse(400, 'invitation_token_invalid')),
    );
    renderWithProviders(<AcceptInvitationPage />, { initialEntries: ['/?token=expired-token'] });
    const user = userEvent.setup();

    await user.type(screen.getByLabelText(/^Отображаемое имя/), 'Иван Иванов');
    await user.type(screen.getByLabelText(/^Пароль/), 'password-123');
    await user.type(screen.getByLabelText(/^Повторите пароль/), 'password-123');
    await user.click(screen.getByRole('button', { name: 'Создать аккаунт' }));

    expect(
      await screen.findByText(
        'Приглашение недействительно или истекло. Попросите администратора отправить новое приглашение.',
      ),
    ).toBeInTheDocument();
  });
});
