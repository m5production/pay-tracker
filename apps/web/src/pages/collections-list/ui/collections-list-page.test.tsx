import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { storeSession } from '../../../entities/session';
import {
  adminSession,
  createTestQueryClient,
  jsonResponse,
  mockApiRoutes,
  page,
  renderWithProviders,
  requestsTo,
  testCollection,
  testSession,
} from '../../../shared/test';
import { CollectionsListPage } from './collections-list-page';

function renderList(session = adminSession, initialEntry = '/') {
  const queryClient = createTestQueryClient();
  storeSession(queryClient, session);
  return renderWithProviders(<CollectionsListPage />, {
    queryClient,
    initialEntries: [initialEntry],
  });
}

describe('CollectionsListPage', () => {
  it('renders collections with status filter from the URL', async () => {
    const fetchMock = mockApiRoutes({
      'GET /collections': () => jsonResponse(page([testCollection()])),
    });
    renderList(adminSession, '/?status=draft&page=1');

    const link = await screen.findByRole('link', { name: 'Подарок учителю' });
    expect(link).toHaveAttribute('href', `/collections/${testCollection().id}`);
    expect(screen.getAllByText('Черновик').length).toBeGreaterThan(0);
    expect(screen.getByText(/Участников: 5/)).toBeInTheDocument();
    const url = new URL(requestsTo(fetchMock, 'GET', '/collections')[0]?.url ?? '');
    expect(url.searchParams.get('status')).toBe('draft');
  });

  it('shows the create button only to moderator and admin', async () => {
    mockApiRoutes({ 'GET /collections': () => jsonResponse(page([])) });
    renderList(adminSession);
    expect(await screen.findByRole('link', { name: 'Создать сбор' })).toHaveAttribute(
      'href',
      '/collections/new',
    );
  });

  it('hides the create button for a regular user', async () => {
    mockApiRoutes({ 'GET /collections': () => jsonResponse(page([])) });
    renderList(testSession);
    await screen.findByText(/Пока нет доступных сборов/);
    expect(screen.queryByRole('link', { name: 'Создать сбор' })).not.toBeInTheDocument();
  });

  it('shows the create button for a moderator', async () => {
    mockApiRoutes({ 'GET /collections': () => jsonResponse(page([])) });
    renderList({ ...testSession, user: { ...testSession.user, role: 'moderator' } });
    expect(await screen.findByRole('link', { name: 'Создать сбор' })).toBeInTheDocument();
  });

  it('applies a status filter and resets the page', async () => {
    const fetchMock = mockApiRoutes({
      'GET /collections': () => jsonResponse(page([testCollection()], 50, 2)),
    });
    renderList(adminSession, '/?page=2');
    const user = userEvent.setup();

    await screen.findByRole('link', { name: 'Подарок учителю' });
    await user.click(screen.getByLabelText('Статус', { selector: 'input' }));
    await user.click(await screen.findByRole('option', { name: 'Активный' }));

    await waitFor(() => expect(requestsTo(fetchMock, 'GET', '/collections')).toHaveLength(2));
    const url = new URL(requestsTo(fetchMock, 'GET', '/collections')[1]?.url ?? '');
    expect(url.searchParams.get('status')).toBe('active');
    expect(url.searchParams.get('page')).toBe('1');
  });
});
