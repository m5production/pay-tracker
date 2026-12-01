import type { CollectionDetails } from '@pay-tracker/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { storeSession } from '../../../entities/session';
import {
  adminSession,
  createTestQueryClient,
  jsonResponse,
  mockApiRoutes,
  renderWithProviders,
  requestsTo,
  testCollection,
  testStage,
} from '../../../shared/test';
import { CollectionPage } from './collection-page';

const collectionPath = `/collections/${testCollection().id}`;
const pastStage = testStage({ endDate: '2026-03-31' });
const futureStage = testStage({
  id: '66666666-6666-4666-8666-666666666666',
  sequence: 2,
  startDate: '2026-04-01',
  endDate: '2026-04-30',
});

function stagedCollection(): CollectionDetails {
  return testCollection({
    status: 'active',
    type: 'staged',
    fixedAmountMinor: null,
    stages: [pastStage, futureStage],
  });
}

function renderStaged(
  handlers: Record<string, (request: Request) => Response | Promise<Response>> = {},
) {
  let current = stagedCollection();
  const fetchMock = mockApiRoutes({
    [`GET ${collectionPath}`]: () => jsonResponse(current),
    ...handlers,
  });
  const queryClient = createTestQueryClient();
  storeSession(queryClient, adminSession);
  renderWithProviders(
    <Routes>
      <Route path="/collections/:collectionId" element={<CollectionPage />} />
    </Routes>,
    { queryClient, initialEntries: [collectionPath] },
  );
  return { fetchMock, refresh: (next: CollectionDetails) => (current = next) };
}

describe('StageManager', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-03-15T12:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('locks started stages and allows editing future ones', async () => {
    const { fetchMock } = renderStaged({
      [`PATCH ${collectionPath}/stages/${futureStage.id}`]: () =>
        jsonResponse({ ...futureStage, endDate: '2026-04-20' }),
    });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

    expect(await screen.findByText('Уже начался')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Изменить этап 1' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Изменить этап 2' }));
    const input = screen.getByLabelText(/^Дата окончания/);
    await user.clear(input);
    await user.type(input, '2026-04-20');
    await user.clear(screen.getByLabelText(/^Сумма, ₽/));
    await user.type(screen.getByLabelText(/^Сумма, ₽/), '400');
    await user.click(screen.getByRole('button', { name: 'Сохранить' }));

    await waitFor(() =>
      expect(requestsTo(fetchMock, 'PATCH', `/stages/${futureStage.id}`)).toHaveLength(1),
    );
    expect(await requestsTo(fetchMock, 'PATCH', `/stages/${futureStage.id}`)[0]?.json()).toEqual({
      endDate: '2026-04-20',
      fixedAmountMinor: 40000,
    });
  });

  it('deletes a future stage after confirmation handling void 204', async () => {
    const { fetchMock } = renderStaged({
      [`DELETE ${collectionPath}/stages/${futureStage.id}`]: () =>
        new Response(null, { status: 204 }),
    });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

    await user.click(await screen.findByRole('button', { name: 'Удалить этап 2' }));
    expect(requestsTo(fetchMock, 'DELETE', `/stages/${futureStage.id}`)).toHaveLength(0);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Удалить' }));

    await waitFor(() =>
      expect(requestsTo(fetchMock, 'DELETE', `/stages/${futureStage.id}`)).toHaveLength(1),
    );
  });

  it('adds a stage through the boundary insert endpoint', async () => {
    const { fetchMock } = renderStaged({
      [`POST ${collectionPath}/stages`]: () => jsonResponse(testStage({ sequence: 2 }), 201),
    });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

    await user.click(await screen.findByRole('button', { name: 'Добавить этап' }));
    const input = screen.getByLabelText(/^Дата окончания/);
    await user.clear(input);
    await user.type(input, '2026-04-15');
    await user.type(screen.getByLabelText(/^Сумма, ₽/), '500');
    await user.click(screen.getByRole('button', { name: 'Сохранить' }));

    await waitFor(() => expect(requestsTo(fetchMock, 'POST', '/stages')).toHaveLength(1));
    expect(await requestsTo(fetchMock, 'POST', '/stages')[0]?.json()).toEqual({
      endDate: '2026-04-15',
      fixedAmountMinor: 50000,
    });
  });

  it('validates money before calling the API', async () => {
    const { fetchMock } = renderStaged();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

    await user.click(await screen.findByRole('button', { name: 'Добавить этап' }));
    await user.type(screen.getByLabelText(/^Сумма, ₽/), 'abc');
    await user.click(screen.getByRole('button', { name: 'Сохранить' }));

    expect(await screen.findByText(/Укажите сумму в рублях/u)).toBeInTheDocument();
    expect(requestsTo(fetchMock, 'POST', '/stages')).toHaveLength(0);
  });
});
