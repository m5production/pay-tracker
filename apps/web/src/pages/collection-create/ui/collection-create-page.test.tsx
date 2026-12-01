import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

import { storeSession } from '../../../entities/session';
import {
  adminSession,
  createTestQueryClient,
  jsonResponse,
  mockApiRoutes,
  renderWithProviders,
  requestsTo,
  testCollection,
  testSession,
} from '../../../shared/test';
import { CollectionCreatePage } from './collection-create-page';

function renderCreate(session = adminSession) {
  const queryClient = createTestQueryClient();
  storeSession(queryClient, session);
  return renderWithProviders(
    <Routes>
      <Route path="/collections/new" element={<CollectionCreatePage />} />
      <Route path="/collections/:collectionId" element={<div>collection detail</div>} />
    </Routes>,
    { queryClient, initialEntries: ['/collections/new'] },
  );
}

async function fillBaseFields(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/^Название/), 'Подарок учителю');
  await user.type(screen.getByLabelText(/^Цель/), 'К 8 марта');
}

describe('CollectionCreatePage', () => {
  it('creates a regular fixed draft with minor-unit money conversion', async () => {
    const fetchMock = mockApiRoutes({
      'POST /collections': () => jsonResponse(testCollection(), 201),
    });
    renderCreate();
    const user = userEvent.setup();

    await fillBaseFields(user);
    await user.type(screen.getByLabelText(/^Сумма с участника/), '500,50');
    await user.click(screen.getByRole('button', { name: 'Создать черновик' }));

    expect(await screen.findByText('collection detail')).toBeInTheDocument();
    const body = (await requestsTo(fetchMock, 'POST', '/collections')[0]?.json()) as Record<
      string,
      unknown
    >;
    expect(body).toMatchObject({
      title: 'Подарок учителю',
      goal: 'К 8 марта',
      type: 'regular',
      amountType: 'fixed',
      fixedAmountMinor: 50050,
      paymentMethods: ['bank_transfer'],
      requireReceipt: true,
      access: 'closed',
      visibility: { members: true, amounts: true, comments: true },
    });
    expect(body.stages).toBeUndefined();
    expect(requestsTo(fetchMock, 'POST', '/collections')[0]?.headers.get('X-CSRF-Token')).toBe(
      adminSession.csrfToken,
    );
  });

  it('blocks submit with Russian continuity errors for broken stages', async () => {
    const fetchMock = mockApiRoutes({
      'POST /collections': () => jsonResponse(testCollection(), 201),
    });
    renderCreate();
    const user = userEvent.setup();

    await fillBaseFields(user);
    await user.click(screen.getByText('Многоэтапный'));
    await user.click(screen.getByRole('button', { name: 'Создать черновик' }));

    expect(
      await screen.findAllByText(
        /Последний этап должен заканчиваться в дату окончания сбора|Укажите сумму/u,
      ),
    ).not.toHaveLength(0);
    expect(requestsTo(fetchMock, 'POST', '/collections')).toHaveLength(0);
  });

  it('sends contiguous stages for a staged collection', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      vi.setSystemTime(new Date('2026-01-10T12:00:00Z'));
      const fetchMock = mockApiRoutes({
        'POST /collections': () =>
          jsonResponse(testCollection({ type: 'staged', fixedAmountMinor: null }), 201),
      });
      renderCreate();
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

      await fillBaseFields(user);
      const start = screen.getByLabelText(/^Дата начала/);
      const end = screen.getByLabelText(/^Дата окончания/);
      await user.clear(start);
      await user.type(start, '2026-03-01');
      await user.clear(end);
      await user.type(end, '2026-03-31');
      await user.click(screen.getByText('Многоэтапный'));

      const endDates = screen.getAllByLabelText(/^Дата окончания/);
      await user.clear(endDates[1] as HTMLElement);
      await user.type(endDates[1] as HTMLElement, '2026-03-15');
      await user.type(screen.getAllByLabelText(/^Сумма, ₽/)[0] as HTMLElement, '300');
      await user.type(screen.getAllByLabelText(/^Сумма, ₽/)[1] as HTMLElement, '200');
      await user.click(screen.getByRole('button', { name: 'Создать черновик' }));

      expect(await screen.findByText('collection detail')).toBeInTheDocument();
      const body = (await requestsTo(fetchMock, 'POST', '/collections')[0]?.json()) as Record<
        string,
        unknown
      >;
      expect(body.stages).toEqual([
        { endDate: '2026-03-15', fixedAmountMinor: 30000 },
        { endDate: '2026-03-31', fixedAmountMinor: 20000 },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('denies creation form to a regular user without calling the API', async () => {
    const fetchMock = mockApiRoutes({});
    renderCreate(testSession);

    expect(
      await screen.findByText('Создавать сборы могут только модераторы и администраторы.'),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Название/)).not.toBeInTheDocument();
    await waitFor(() => expect(fetchMock).not.toHaveBeenCalled());
  });
});
