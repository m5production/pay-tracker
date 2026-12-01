import type { CollectionDetails } from '@pay-tracker/contracts';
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
  testStage,
} from '../../../shared/test';
import { CollectionPage } from './collection-page';

const collectionPath = `/collections/${testCollection().id}`;

type Handlers = Record<string, (request: Request) => Response | Promise<Response>>;

function renderPage(
  session = adminSession,
  collection: CollectionDetails = testCollection(),
  handlers: Handlers = {},
) {
  mockApiRoutes({ [`GET ${collectionPath}`]: () => jsonResponse(collection), ...handlers });
  const queryClient = createTestQueryClient();
  storeSession(queryClient, session);
  return renderWithProviders(
    <Routes>
      <Route path="/collections/:collectionId" element={<CollectionPage />} />
    </Routes>,
    { queryClient, initialEntries: [collectionPath] },
  );
}

describe('CollectionPage', () => {
  it('renders parameters, totals and acceptance hint from the server projection', async () => {
    renderPage(
      adminSession,
      testCollection({
        status: 'active',
        totals: {
          confirmedAmountMinor: 100000,
          pendingAmountMinor: 50000,
          paidMemberCount: 2,
          unpaidMemberCount: 3,
        },
      }),
    );

    expect(await screen.findByRole('heading', { name: 'Подарок учителю' })).toBeInTheDocument();
    expect(screen.getByText('Активный')).toBeInTheDocument();
    expect(screen.getByText(/приём с/u)).toBeInTheDocument();
    expect(screen.getByText('1 000,00 ₽')).toBeInTheDocument();
    expect(screen.getByText('Закрытый')).toBeInTheDocument();
  });

  it('publishes a draft after confirmation with CSRF', async () => {
    let current = testCollection();
    let publishCount = 0;
    const requests: Request[] = [];
    renderPage(adminSession, testCollection(), {
      [`GET ${collectionPath}`]: () => jsonResponse(current),
      [`POST ${collectionPath}/publish`]: (request) => {
        requests.push(request);
        publishCount += 1;
        current = testCollection({ status: 'active' });
        return jsonResponse(current);
      },
    });
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Опубликовать' }));
    expect(publishCount).toBe(0);
    await user.click(
      within(screen.getByRole('dialog'))
        .getAllByRole('button', { name: 'Опубликовать' })
        .at(-1) as HTMLElement,
    );

    await waitFor(() => expect(publishCount).toBe(1));
    expect(requests[0]?.headers.get('X-CSRF-Token')).toBe(adminSession.csrfToken);
    expect(await screen.findByText('Активный')).toBeInTheDocument();
  });

  it('shows invalid_state_transition conflict for a stale status', async () => {
    mockApiRoutes({
      [`GET ${collectionPath}`]: () => jsonResponse(testCollection()),
      [`POST ${collectionPath}/publish`]: () => problemResponse(409, 'invalid_state_transition'),
    });
    const queryClient = createTestQueryClient();
    storeSession(queryClient, adminSession);
    renderWithProviders(
      <Routes>
        <Route path="/collections/:collectionId" element={<CollectionPage />} />
      </Routes>,
      { queryClient, initialEntries: [collectionPath] },
    );
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Опубликовать' }));
    await user.click(
      within(screen.getByRole('dialog'))
        .getAllByRole('button', { name: 'Опубликовать' })
        .at(-1) as HTMLElement,
    );

    expect(await screen.findByText(/Статус сбора уже изменился/u)).toBeInTheDocument();
  });

  it('shows read-only stage table and hides lifecycle actions for a participant', async () => {
    renderPage(
      testSession,
      testCollection({
        status: 'active',
        type: 'staged',
        stages: [
          testStage(),
          testStage({
            id: '66666666-6666-4666-8666-666666666666',
            sequence: 2,
            startDate: '2026-04-01',
            endDate: '2026-04-30',
          }),
        ],
      }),
    );

    expect(await screen.findByRole('table', { name: 'Этапы сбора' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Опубликовать' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Добавить этап' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Редактировать' })).not.toBeInTheDocument();
  });

  it('shows not found for an inaccessible collection', async () => {
    mockApiRoutes({ [`GET ${collectionPath}`]: () => problemResponse(404, 'not_found') });
    const queryClient = createTestQueryClient();
    storeSession(queryClient, testSession);
    renderWithProviders(
      <Routes>
        <Route path="/collections/:collectionId" element={<CollectionPage />} />
      </Routes>,
      { queryClient, initialEntries: [collectionPath] },
    );

    expect(
      await screen.findByText('Сбор не найден или у вас нет к нему доступа.'),
    ).toBeInTheDocument();
  });
});
