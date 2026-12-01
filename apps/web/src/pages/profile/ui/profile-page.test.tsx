import { logout } from '@pay-tracker/contracts';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { sessionQueryKeys, storeSession } from '../../../entities/session';
import {
  createTestQueryClient,
  jsonResponse,
  problemResponse,
  renderWithProviders,
  requestAt,
  testSession,
} from '../../../shared/test';
import { ProfilePage } from './profile-page';

function renderProfile() {
  const queryClient = createTestQueryClient();
  storeSession(queryClient, testSession);
  return renderWithProviders(<ProfilePage />, { queryClient });
}

describe('ProfilePage', () => {
  it('updates display name with CSRF and refreshes the cached user', async () => {
    const updatedUser = { ...testSession.user, displayName: 'Иван Петров' };
    const fetchMock = vi.fn<typeof fetch>(async () => jsonResponse(updatedUser));
    vi.stubGlobal('fetch', fetchMock);
    const { queryClient } = renderProfile();
    const user = userEvent.setup();

    const input = screen.getByLabelText(/^Отображаемое имя/);
    await user.clear(input);
    await user.type(input, 'Иван Петров');
    await user.click(screen.getByRole('button', { name: 'Сохранить профиль' }));

    expect(await screen.findByText('Отображаемое имя обновлено.')).toBeInTheDocument();
    const request = requestAt(fetchMock);
    expect(request.method).toBe('PATCH');
    expect(request.headers.get('X-CSRF-Token')).toBe('csrf-token-for-test');
    expect(await request.json()).toEqual({ displayName: 'Иван Петров' });
    expect(queryClient.getQueryData(sessionQueryKeys.current)).toMatchObject({ user: updatedUser });

    await user.type(input, '!');
    expect(screen.queryByText('Отображаемое имя обновлено.')).not.toBeInTheDocument();
  });

  it('refreshes CSRF and retries once without losing the edited display name', async () => {
    const updatedUser = { ...testSession.user, displayName: 'Иван Петров' };
    const refreshedSession = { ...testSession, csrfToken: 'refreshed-csrf-token' };
    let profilePatchCount = 0;
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const request = input as Request;
      if (request.url.endsWith('/users/me/profile')) {
        profilePatchCount += 1;
        return profilePatchCount === 1
          ? problemResponse(403, 'csrf_token_invalid')
          : jsonResponse(updatedUser);
      }
      return jsonResponse(refreshedSession);
    });
    vi.stubGlobal('fetch', fetchMock);
    renderProfile();
    const user = userEvent.setup();

    const input = screen.getByLabelText(/^Отображаемое имя/);
    await user.clear(input);
    await user.type(input, 'Иван Петров');
    await user.click(screen.getByRole('button', { name: 'Сохранить профиль' }));

    expect(await screen.findByText('Отображаемое имя обновлено.')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Отображаемое имя/)).toHaveValue('Иван Петров');
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(profilePatchCount).toBe(2);
    expect(requestAt(fetchMock, 1).url).toContain('/auth/session');
    expect(requestAt(fetchMock, 2).headers.get('X-CSRF-Token')).toBe('refreshed-csrf-token');
  });

  it('surfaces a session refresh failure without claiming that CSRF was refreshed', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const request = input as Request;
      if (request.url.endsWith('/users/me/profile')) {
        return problemResponse(403, 'csrf_token_invalid');
      }
      return problemResponse(500, 'internal_error');
    });
    vi.stubGlobal('fetch', fetchMock);
    const { queryClient } = renderProfile();
    const user = userEvent.setup();

    const input = screen.getByLabelText(/^Отображаемое имя/);
    await user.clear(input);
    await user.type(input, 'Иван Петров');
    await user.click(screen.getByRole('button', { name: 'Сохранить профиль' }));

    expect(
      await screen.findByText('Не удалось сохранить профиль. Попробуйте ещё раз.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Сессия обновлена. Повторите действие.')).not.toBeInTheDocument();
    expect(screen.getByLabelText(/^Отображаемое имя/)).toHaveValue('Иван Петров');
    expect(queryClient.getQueryData(sessionQueryKeys.current)).toEqual(testSession);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });

  it('changes password, refreshes rotated session CSRF and uses it for the next mutation', async () => {
    const rotatedSession = { ...testSession, csrfToken: 'rotated-csrf-token' };
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const request = input as Request;
      if (request.url.endsWith('/auth/password/change')) {
        return new Response(null, { status: 204 });
      }
      if (request.url.endsWith('/auth/session')) {
        return jsonResponse(rotatedSession);
      }
      return new Response(null, { status: 204 });
    });
    vi.stubGlobal('fetch', fetchMock);
    renderProfile();
    const user = userEvent.setup();

    await user.type(screen.getByLabelText(/^Текущий пароль/), 'old-password');
    await user.type(screen.getByLabelText(/^Новый пароль/), 'new-password-1');
    await user.type(screen.getByLabelText(/^Повторите новый пароль/), 'new-password-1');
    await user.click(screen.getByRole('button', { name: 'Изменить пароль' }));

    expect(
      await screen.findByText('Текущая сессия сохранена, остальные сессии завершены.'),
    ).toBeInTheDocument();
    expect(await requestAt(fetchMock, 0).json()).toEqual({
      currentPassword: 'old-password',
      newPassword: 'new-password-1',
    });
    expect(requestAt(fetchMock, 1).method).toBe('GET');

    await logout();

    expect(requestAt(fetchMock, 2).headers.get('X-CSRF-Token')).toBe('rotated-csrf-token');
  });

  it('shows wrong-current-password error without clearing the active session', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const request = input as Request;
      if (request.url.endsWith('/auth/password/change')) {
        return problemResponse(401, 'unauthenticated');
      }
      return jsonResponse(testSession);
    });
    vi.stubGlobal('fetch', fetchMock);
    const { queryClient } = renderProfile();
    const user = userEvent.setup();

    await user.type(screen.getByLabelText(/^Текущий пароль/), 'wrong-password');
    await user.type(screen.getByLabelText(/^Новый пароль/), 'new-password-1');
    await user.type(screen.getByLabelText(/^Повторите новый пароль/), 'new-password-1');
    await user.click(screen.getByRole('button', { name: 'Изменить пароль' }));

    expect(await screen.findByText('Текущий пароль указан неверно.')).toBeInTheDocument();
    await waitFor(() =>
      expect(queryClient.getQueryData(sessionQueryKeys.current)).toEqual(testSession),
    );
  });
});
