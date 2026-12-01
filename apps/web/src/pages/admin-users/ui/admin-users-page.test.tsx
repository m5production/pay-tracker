import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import {
  jsonResponse,
  mockApiRoutes,
  page,
  problemResponse,
  renderWithProviders,
  requestsTo,
  testUser,
} from '../../../shared/test';
import { AdminUsersPage } from './admin-users-page';

describe('AdminUsersPage', () => {
  it('lists users with filters from the URL and links to the detail page', async () => {
    const fetchMock = mockApiRoutes({
      'GET /admin/users': () =>
        jsonResponse(
          page(
            [testUser(), testUser({ id: 'deleted-id', displayName: 'Пётр', status: 'deleted' })],
            41,
            2,
          ),
        ),
    });
    renderWithProviders(<AdminUsersPage />, {
      initialEntries: ['/admin/users?page=2&status=active&role=bogus&query=мария'],
    });

    const link = await screen.findByRole('link', { name: 'Мария Смирнова' });
    expect(link).toHaveAttribute('href', `/admin/users/${testUser().id}`);
    expect(within(screen.getByRole('table')).getByText('Удалён')).toBeInTheDocument();
    expect(screen.getByText('Всего: 41')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Страница 3' })).toBeInTheDocument();

    const url = new URL(requestsTo(fetchMock, 'GET', '/admin/users')[0]?.url ?? '');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      page: '2',
      pageSize: '20',
      status: 'active',
      query: 'мария',
    });
  });

  it('resets the page when the search query changes', async () => {
    const fetchMock = mockApiRoutes({
      'GET /admin/users': () => jsonResponse(page([testUser()], 41, 2)),
    });
    renderWithProviders(<AdminUsersPage />, { initialEntries: ['/admin/users?page=2'] });
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText('Поиск по имени или e-mail'), 'maria');
    await user.click(screen.getByRole('button', { name: 'Найти' }));

    await waitFor(() => expect(requestsTo(fetchMock, 'GET', '/admin/users')).toHaveLength(2));
    const url = new URL(requestsTo(fetchMock, 'GET', '/admin/users')[1]?.url ?? '');
    expect(url.searchParams.get('query')).toBe('maria');
    expect(url.searchParams.get('page')).toBe('1');
  });

  it('shows the backend 403 for a non-admin user', async () => {
    mockApiRoutes({ 'GET /admin/users': () => problemResponse(403, 'forbidden') });
    renderWithProviders(<AdminUsersPage />, { initialEntries: ['/admin/users'] });

    expect(await screen.findByText('Раздел доступен только администраторам.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});
