import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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
  testInvitation,
  testUser,
} from '../../../shared/test';
import { AdminInvitationsPage } from './admin-invitations-page';

const invitationPath = `/admin/invitations/${testInvitation().id}`;

function renderInvitations(initialEntry = '/admin/invitations') {
  const queryClient = createTestQueryClient();
  storeSession(queryClient, adminSession);
  return renderWithProviders(<AdminInvitationsPage />, {
    queryClient,
    initialEntries: [initialEntry],
  });
}

describe('AdminInvitationsPage', () => {
  it('creates an invitation, omits a blank name and refreshes invitation and user lists', async () => {
    const fetchMock = mockApiRoutes({
      'GET /admin/invitations': () => jsonResponse(page([])),
      'POST /admin/invitations': () => jsonResponse(testInvitation(), 201),
    });
    const { queryClient } = renderInvitations();
    queryClient.setQueryData(['admin', 'users', 'list', { page: 1 }], page([testUser()]));
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText(/^E-mail/), 'new@example.com');
    await user.click(screen.getByRole('button', { name: 'Отправить приглашение' }));

    expect(
      await screen.findByText('Письмо со ссылкой отправлено на new@example.com.'),
    ).toBeInTheDocument();
    const [request] = requestsTo(fetchMock, 'POST', '/admin/invitations');
    expect(request?.headers.get('X-CSRF-Token')).toBe(adminSession.csrfToken);
    expect(await request?.json()).toEqual({ email: 'new@example.com' });
    expect(screen.getByLabelText(/^E-mail/)).toHaveValue('');
    await waitFor(() => expect(requestsTo(fetchMock, 'GET', '/admin/invitations')).toHaveLength(2));
    expect(queryClient.getQueryState(['admin', 'users', 'list', { page: 1 }])?.isInvalidated).toBe(
      true,
    );
  });

  it('maps an already used email to the email field and keeps the input', async () => {
    mockApiRoutes({
      'GET /admin/invitations': () => jsonResponse(page([])),
      'POST /admin/invitations': () => problemResponse(409, 'email_already_used'),
    });
    renderInvitations();
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText(/^E-mail/), 'maria@example.com');
    await user.click(screen.getByRole('button', { name: 'Отправить приглашение' }));

    expect(
      await screen.findByText('Пользователь с таким e-mail уже зарегистрирован или удалён'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/^E-mail/)).toHaveValue('maria@example.com');
  });

  it('resends an active invitation after confirmation', async () => {
    const fetchMock = mockApiRoutes({
      'GET /admin/invitations': () => jsonResponse(page([testInvitation()])),
      [`POST ${invitationPath}/resend`]: () => jsonResponse(testInvitation()),
    });
    renderInvitations();
    const user = userEvent.setup();

    await user.click(
      await screen.findByRole('button', {
        name: 'Отправить повторно приглашение для new@example.com',
      }),
    );
    expect(requestsTo(fetchMock, 'POST', '/resend')).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Отправить' }));

    expect(
      await screen.findByText(
        'Приглашение для new@example.com отправлено повторно. Предыдущая ссылка больше не действует.',
      ),
    ).toBeInTheDocument();
    expect(requestsTo(fetchMock, 'POST', '/resend')).toHaveLength(1);
  });

  it('shows a conflict when revoking an invitation that is no longer active and refetches', async () => {
    const fetchMock = mockApiRoutes({
      'GET /admin/invitations': () => jsonResponse(page([testInvitation()])),
      [`POST ${invitationPath}/revoke`]: () => problemResponse(409, 'conflict'),
    });
    renderInvitations();
    const user = userEvent.setup();

    await user.click(
      await screen.findByRole('button', { name: 'Отозвать приглашение для new@example.com' }),
    );
    await user.click(screen.getByRole('button', { name: 'Отозвать' }));

    expect(
      await screen.findByText('Приглашение уже неактивно. Список обновлён.'),
    ).toBeInTheDocument();
    await waitFor(() => expect(requestsTo(fetchMock, 'GET', '/admin/invitations')).toHaveLength(2));
  });

  it('shows statuses and offers actions only for active invitations', async () => {
    const fetchMock = mockApiRoutes({
      'GET /admin/invitations': () =>
        jsonResponse(
          page([
            testInvitation({ id: 'used-id', email: 'used@example.com', status: 'used' }),
            testInvitation({ id: 'expired-id', email: 'old@example.com', status: 'expired' }),
          ]),
        ),
    });
    renderInvitations('/admin/invitations?status=used');

    const table = await screen.findByRole('table', { name: 'Список приглашений' });
    expect(within(table).getByText('Принято')).toBeInTheDocument();
    expect(within(table).getByText('Истекло')).toBeInTheDocument();
    expect(within(table).queryByRole('button')).not.toBeInTheDocument();
    const url = new URL(requestsTo(fetchMock, 'GET', '/admin/invitations')[0]?.url ?? '');
    expect(url.searchParams.get('status')).toBe('used');
  });

  it('shows the backend 403 for a non-admin user', async () => {
    mockApiRoutes({ 'GET /admin/invitations': () => problemResponse(403, 'forbidden') });
    renderInvitations();

    expect(await screen.findByText('Раздел доступен только администраторам.')).toBeInTheDocument();
  });
});
