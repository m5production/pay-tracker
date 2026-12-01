import type { CollectionDetails, Member } from '@pay-tracker/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';

import { storeSession } from '../../../entities/session';
import {
  adminSession,
  createTestQueryClient,
  jsonResponse,
  mockApiRoutes,
  problemResponse,
  renderWithProviders,
  requestsTo,
  testCollection,
  testSession,
  testUser,
} from '../../../shared/test';
import { CollectionPage } from './collection-page';

const collectionPath = `/collections/${testCollection().id}`;

function testMember(overrides: Partial<Member> = {}): Member {
  return {
    id: '77777777-7777-4777-8777-777777777777',
    collectionId: testCollection().id,
    user: { ...testUser(), id: '22222222-2222-4222-8222-222222222222', displayName: 'Пётр Петров' },
    status: 'active',
    startStageId: null,
    createdAt: '2026-02-01T09:00:00.000Z',
    removedAt: null,
    removedByUserId: null,
    ...overrides,
  };
}

function renderWithMembers(
  collection: CollectionDetails,
  handlers: Record<string, (request: Request) => Response | Promise<Response>> = {},
  session = adminSession,
) {
  const fetchMock = mockApiRoutes({
    [`GET ${collectionPath}`]: () => jsonResponse(collection),
    ...handlers,
  });
  const queryClient = createTestQueryClient();
  storeSession(queryClient, session);
  renderWithProviders(
    <Routes>
      <Route path="/collections/:collectionId" element={<CollectionPage />} />
    </Routes>,
    { queryClient, initialEntries: [collectionPath] },
  );
  return fetchMock;
}

describe('MemberManager', () => {
  it('renders members with statuses and management actions for admin', async () => {
    renderWithMembers(
      testCollection({
        members: [
          testMember(),
          testMember({
            id: '88888888-8888-4888-8888-888888888888',
            user: {
              ...testUser(),
              id: '33333333-3333-4333-8333-333333333333',
              displayName: 'Анна Сидорова',
            },
            status: 'removed',
            removedAt: '2026-02-10T10:00:00.000Z',
          }),
        ],
      }),
    );

    expect(await screen.findByText('Пётр Петров')).toBeInTheDocument();
    expect(screen.getByText('Исключён')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Исключить участника Пётр Петров' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Вернуть участника Анна Сидорова' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Добавить участника' })).toBeInTheDocument();
  });

  it('hides management actions for participants but shows the member list', async () => {
    renderWithMembers(
      testCollection({ status: 'active', members: [testMember()] }),
      {},
      testSession,
    );

    expect(await screen.findByText('Пётр Петров')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Добавить участника' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Исключить участника/ })).not.toBeInTheDocument();
  });

  it('adds a member through the directory search with CSRF', async () => {
    const fetchMock = renderWithMembers(testCollection({ members: [testMember()] }), {
      'GET /users/directory': () =>
        jsonResponse({
          items: [
            {
              id: '99999999-9999-4999-8999-999999999999',
              displayName: 'Новый Участник',
              email: 'new@example.com',
            },
          ],
        }),
      [`POST ${collectionPath}/members`]: () => jsonResponse(testMember(), 201),
    });
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Добавить участника' }));
    await waitFor(() =>
      expect(requestsTo(fetchMock, 'GET', '/users/directory').length).toBeGreaterThan(0),
    );
    const selectInput = screen.getByLabelText(/^Пользователь/, { selector: 'input' });
    await user.click(selectInput);
    await user.click(await screen.findByRole('option', { name: /Новый Участник/ }));
    await user.click(screen.getByRole('button', { name: 'Добавить' }));

    await waitFor(() => expect(requestsTo(fetchMock, 'POST', '/members')).toHaveLength(1));
    const request = requestsTo(fetchMock, 'POST', '/members')[0] as Request;
    expect(request.headers.get('X-CSRF-Token')).toBe(adminSession.csrfToken);
    expect(await request.json()).toEqual({ userId: '99999999-9999-4999-8999-999999999999' });
  });

  it('removes a member after confirmation handling void 204', async () => {
    const fetchMock = renderWithMembers(testCollection({ members: [testMember()] }), {
      [`DELETE ${collectionPath}/members/${testMember().id}`]: () =>
        new Response(null, { status: 204 }),
    });
    const user = userEvent.setup();

    await user.click(
      await screen.findByRole('button', { name: 'Исключить участника Пётр Петров' }),
    );
    expect(requestsTo(fetchMock, 'DELETE', `/members/${testMember().id}`)).toHaveLength(0);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Исключить' }));

    await waitFor(() =>
      expect(requestsTo(fetchMock, 'DELETE', `/members/${testMember().id}`)).toHaveLength(1),
    );
  });

  it('shows the BR-MBR-05 refusal reason from member_has_active_contribution', async () => {
    renderWithMembers(testCollection({ members: [testMember()] }), {
      [`DELETE ${collectionPath}/members/${testMember().id}`]: () =>
        problemResponse(409, 'member_has_active_contribution'),
    });
    const user = userEvent.setup();

    await user.click(
      await screen.findByRole('button', { name: 'Исключить участника Пётр Петров' }),
    );
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Исключить' }));

    expect(await screen.findByText(/У участника есть действующий взнос/u)).toBeInTheDocument();
  });

  it('restores a removed member after confirmation', async () => {
    const removed = testMember({ status: 'removed', removedAt: '2026-02-10T10:00:00.000Z' });
    const fetchMock = renderWithMembers(testCollection({ members: [removed] }), {
      [`POST ${collectionPath}/members/${removed.id}/restore`]: () =>
        jsonResponse({ ...removed, status: 'active' }),
    });
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Вернуть участника Пётр Петров' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Вернуть' }));

    await waitFor(() => expect(requestsTo(fetchMock, 'POST', '/restore')).toHaveLength(1));
  });

  it('updates startStage for a staged member and maps the active contribution refusal', async () => {
    const stagedCollection = testCollection({
      type: 'staged',
      status: 'active',
      fixedAmountMinor: null,
      stages: [
        {
          id: 's1',
          collectionId: testCollection().id,
          sequence: 1,
          startDate: '2026-03-01',
          endDate: '2026-03-15',
          fixedAmountMinor: 30000,
          deletedAt: null,
        },
        {
          id: 's2',
          collectionId: testCollection().id,
          sequence: 2,
          startDate: '2026-03-16',
          endDate: '2026-03-31',
          fixedAmountMinor: 30000,
          deletedAt: null,
        },
      ],
      members: [testMember({ startStageId: 's1' })],
    });
    const fetchMock = renderWithMembers(stagedCollection, {
      [`PATCH ${collectionPath}/members/${testMember().id}`]: () =>
        problemResponse(409, 'member_has_active_contribution'),
    });
    const user = userEvent.setup();

    expect(await screen.findByText('с этапа 1')).toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: 'Изменить первый этап участия: Пётр Петров' }),
    );
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByLabelText(/^Первый этап участия/, { selector: 'input' }));
    await user.click((await screen.findAllByRole('option', { name: /Этап 2/ }))[0] as HTMLElement);
    await user.click(within(dialog).getByRole('button', { name: 'Сохранить' }));

    await waitFor(() =>
      expect(requestsTo(fetchMock, 'PATCH', `/members/${testMember().id}`)).toHaveLength(1),
    );
    expect(
      await screen.findByText(/Нельзя сделать первым этапом участия этап позже того/u),
    ).toBeInTheDocument();
  });

  it('does not leak the member block when the projection omits members', async () => {
    renderWithMembers(testCollection());

    await screen.findByRole('heading', { name: 'Подарок учителю' });
    expect(screen.queryByText('Участники')).not.toBeInTheDocument();
  });
});
