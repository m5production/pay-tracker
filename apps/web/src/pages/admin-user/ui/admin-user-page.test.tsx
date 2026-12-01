import type { User } from '@pay-tracker/contracts';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';

import { storeSession } from '../../../entities/session';
import {
  adminSession,
  createTestQueryClient,
  jsonResponse,
  mockApiRoutes,
  page,
  problemResponse,
  renderWithProviders,
  requestsTo,
  testUser,
} from '../../../shared/test';
import { AdminUserPage } from './admin-user-page';

const userPath = `/admin/users/${testUser().id}`;

function renderUserPage() {
  const queryClient = createTestQueryClient();
  storeSession(queryClient, adminSession);
  return renderWithProviders(
    <Routes>
      <Route path="/admin/users/:userId" element={<AdminUserPage />} />
    </Routes>,
    { queryClient, initialEntries: [userPath] },
  );
}

async function chooseRole(label: string) {
  const user = userEvent.setup();
  await user.click(await screen.findByLabelText('Роль пользователя', { selector: 'input' }));
  await user.click(await screen.findByRole('option', { name: label }));
  await user.click(screen.getByRole('button', { name: 'Сохранить роль' }));
}

describe('AdminUserPage', () => {
  it('reassigns the role with CSRF and invalidates user lists', async () => {
    const fetchMock = mockApiRoutes({
      [`GET ${userPath}`]: () => jsonResponse(testUser()),
      [`PATCH ${userPath}/role`]: () => jsonResponse(testUser({ role: 'moderator' })),
    });
    const { queryClient } = renderUserPage();
    queryClient.setQueryData(['admin', 'users', 'list', { page: 1 }], page([testUser()]));

    await chooseRole('Модератор');

    expect(await screen.findByText('Назначена роль «Модератор».')).toBeInTheDocument();
    const [request] = requestsTo(fetchMock, 'PATCH', '/role');
    expect(request?.headers.get('X-CSRF-Token')).toBe(adminSession.csrfToken);
    expect(await request?.json()).toEqual({ role: 'moderator' });
    expect(queryClient.getQueryState(['admin', 'users', 'list', { page: 1 }])?.isInvalidated).toBe(
      true,
    );
  });

  it('shows the last-admin protection error when demoting the last admin', async () => {
    mockApiRoutes({
      [`GET ${userPath}`]: () => jsonResponse(testUser({ role: 'admin' })),
      [`PATCH ${userPath}/role`]: () => problemResponse(409, 'last_admin_required'),
    });
    renderUserPage();

    await chooseRole('Пользователь');

    expect(
      await screen.findByText(/Нельзя удалить или понизить последнего активного администратора/),
    ).toBeInTheDocument();
  });

  it('soft-deletes after confirmation handling the void 204 response, then restores', async () => {
    let current: User = testUser();
    const fetchMock = mockApiRoutes({
      [`GET ${userPath}`]: () => jsonResponse(current),
      [`DELETE ${userPath}`]: () => {
        current = testUser({
          status: 'deleted',
          deletedAt: '2026-03-01T10:00:00.000Z',
          deletedByUserId: adminSession.user.id,
        });
        return new Response(null, { status: 204 });
      },
      [`POST ${userPath}/restore`]: () => {
        current = testUser();
        return jsonResponse(current);
      },
    });
    renderUserPage();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Удалить пользователя' }));
    expect(requestsTo(fetchMock, 'DELETE', userPath)).toHaveLength(0);
    await user.click(await screen.findByRole('button', { name: 'Удалить' }));

    expect(await screen.findByText('Учётная запись помечена как удалённая.')).toBeInTheDocument();
    expect(requestsTo(fetchMock, 'DELETE', userPath)).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: 'Восстановить пользователя' }));

    expect(await screen.findByText('Учётная запись снова доступна.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Удалить пользователя' })).toBeInTheDocument();
  });

  it('shows the last-admin protection error when deleting the last admin', async () => {
    mockApiRoutes({
      [`GET ${userPath}`]: () => jsonResponse(testUser({ role: 'admin' })),
      [`DELETE ${userPath}`]: () => problemResponse(409, 'last_admin_required'),
    });
    renderUserPage();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Удалить пользователя' }));
    await user.click(await screen.findByRole('button', { name: 'Удалить' }));

    expect(
      await screen.findByText(/Нельзя удалить или понизить последнего активного администратора/),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Удалить пользователя' })).toBeInTheDocument();
  });

  it('sends only changed profile fields and maps email conflicts to the field', async () => {
    const fetchMock = mockApiRoutes({
      [`GET ${userPath}`]: () => jsonResponse(testUser()),
      [`PATCH ${userPath}/profile`]: () => problemResponse(409, 'email_already_used'),
    });
    renderUserPage();
    const user = userEvent.setup();

    const email = await screen.findByLabelText(/^E-mail/);
    await user.clear(email);
    await user.type(email, 'taken@example.com');
    await user.click(screen.getByRole('button', { name: 'Сохранить профиль' }));

    expect(
      await screen.findByText('Этот e-mail уже используется другим пользователем'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/^E-mail/)).toHaveValue('taken@example.com');
    expect(await requestsTo(fetchMock, 'PATCH', '/profile')[0]?.json()).toEqual({
      email: 'taken@example.com',
    });
  });

  it('validates the email in Russian before calling the API', async () => {
    const fetchMock = mockApiRoutes({ [`GET ${userPath}`]: () => jsonResponse(testUser()) });
    renderUserPage();
    const user = userEvent.setup();

    const email = await screen.findByLabelText(/^E-mail/);
    await user.clear(email);
    await user.type(email, 'not-an-email');
    await user.click(screen.getByRole('button', { name: 'Сохранить профиль' }));

    expect(await screen.findByText('Введите корректный e-mail')).toBeInTheDocument();
    await waitFor(() => expect(requestsTo(fetchMock, 'PATCH', '/profile')).toHaveLength(0));
  });

  it('shows not found for an unknown user', async () => {
    mockApiRoutes({ [`GET ${userPath}`]: () => problemResponse(404, 'not_found') });
    renderUserPage();

    expect(await screen.findByText('Пользователь не найден.')).toBeInTheDocument();
  });
});
