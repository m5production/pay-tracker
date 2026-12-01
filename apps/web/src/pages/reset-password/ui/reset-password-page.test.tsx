import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { problemResponse, renderWithProviders, requestAt } from '../../../shared/test';
import { ResetPasswordPage } from './reset-password-page';

describe('ResetPasswordPage', () => {
  it('shows the same non-enumerating success message after requesting a reset', async () => {
    const fetchMock = vi.fn<typeof fetch>(
      async () => new Response(JSON.stringify({ message: 'sent' }), { status: 202 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    renderWithProviders(<ResetPasswordPage />);
    const user = userEvent.setup();

    await user.type(screen.getByLabelText(/^Email/), 'ivan@example.com');
    await user.click(screen.getByRole('button', { name: 'Отправить ссылку' }));

    expect(await screen.findByText(/Если аккаунт с таким email существует/)).toBeInTheDocument();
    expect(await requestAt(fetchMock).json()).toEqual({ email: 'ivan@example.com' });
  });

  it('confirms a reset using only token and newPassword', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    renderWithProviders(<ResetPasswordPage />, { initialEntries: ['/?token=reset-token'] });
    const user = userEvent.setup();

    await user.type(screen.getByLabelText(/^Новый пароль/), 'new-password-1');
    await user.type(screen.getByLabelText(/^Повторите пароль/), 'new-password-1');
    await user.click(screen.getByRole('button', { name: 'Изменить пароль' }));

    expect(await screen.findByText('Пароль изменён')).toBeInTheDocument();
    expect(await requestAt(fetchMock).json()).toEqual({
      token: 'reset-token',
      newPassword: 'new-password-1',
    });
  });

  it('maps an expired reset token to a friendly error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () =>
        problemResponse(
          400,
          'password_reset_token_invalid',
          'Invalid or expired password reset token',
        ),
      ),
    );
    renderWithProviders(<ResetPasswordPage />, { initialEntries: ['/?token=expired-token'] });
    const user = userEvent.setup();

    await user.type(screen.getByLabelText(/^Новый пароль/), 'new-password-1');
    await user.type(screen.getByLabelText(/^Повторите пароль/), 'new-password-1');
    await user.click(screen.getByRole('button', { name: 'Изменить пароль' }));

    expect(
      await screen.findByText(
        'Ссылка для сброса пароля недействительна или истекла. Запросите новую ссылку.',
      ),
    ).toBeInTheDocument();
  });
});
