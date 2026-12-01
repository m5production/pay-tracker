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
import { LoginPage } from './login-page';

async function submitLogin(email: string, password: string) {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText(/^Email/), email);
  await user.type(screen.getByLabelText(/^Пароль/), password);
  await user.click(screen.getByRole('button', { name: 'Войти' }));
  return user;
}

describe('LoginPage', () => {
  it('renders a keyboard-accessible Russian password visibility toggle', () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>());
    renderWithProviders(<LoginPage />);

    const toggle = screen.getByRole('button', { name: 'Показать или скрыть пароль' });
    expect(toggle).toHaveAttribute('tabindex', '0');
  });

  it('logs in, stores the session and does not send the repeat password field', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => jsonResponse(testSession));
    vi.stubGlobal('fetch', fetchMock);
    const { queryClient } = renderWithProviders(<LoginPage />);

    await submitLogin('ivan@example.com', 'correct-password');

    await waitFor(() =>
      expect(queryClient.getQueryData(sessionQueryKeys.current)).toEqual(testSession),
    );
    const request = requestAt(fetchMock);
    expect(request.method).toBe('POST');
    expect(request.url).toBe('http://localhost:3000/api/v1/auth/login');
    expect(request.credentials).toBe('include');
    expect(await request.json()).toEqual({
      email: 'ivan@example.com',
      password: 'correct-password',
    });
  });

  it('shows an invalid-credentials error and preserves entered values', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => problemResponse(401, 'unauthenticated'));
    vi.stubGlobal('fetch', fetchMock);
    renderWithProviders(<LoginPage />);

    await submitLogin('ivan@example.com', 'wrong-password');

    expect(await screen.findByText('Неверный email или пароль.')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Email/)).toHaveValue('ivan@example.com');
    expect(screen.getByLabelText(/^Пароль/)).toHaveValue('wrong-password');
  });

  it('validates email locally without sending a request', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);
    renderWithProviders(<LoginPage />);

    await submitLogin('not-an-email', 'password');

    expect(await screen.findByText('Введите корректный email')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
