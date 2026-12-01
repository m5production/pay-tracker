import type { MyStatistics } from '@pay-tracker/contracts';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';

import { storeSession } from '../../../entities/session';
import {
  createTestQueryClient,
  jsonResponse,
  mockApiRoutes,
  renderWithProviders,
  requestsTo,
  testSession,
} from '../../../shared/test';
import { StatisticsPage } from './statistics-page';

function testStatistics(overrides: Partial<MyStatistics> = {}): MyStatistics {
  return {
    from: '2026-09-01',
    to: '2026-12-01',
    totalConfirmedAmountMinor: 150000,
    collections: [
      {
        collectionId: '44444444-4444-4444-8444-444444444444',
        title: 'Подарок учителю',
        startDate: '2026-03-01',
        endDate: '2026-12-31',
        contributions: [
          {
            id: '88888888-8888-4888-8888-888888888888',
            collectionId: '44444444-4444-4444-8444-444444444444',
            stageId: null,
            memberId: '77777777-7777-4777-8777-777777777777',
            userId: testSession.user.id,
            amountMinor: 50000,
            paymentMethod: 'bank_transfer',
            paymentDate: '2026-10-05',
            status: 'confirmed',
            createdAt: '2026-10-05T10:00:00.000Z',
            createdByUserId: testSession.user.id,
            statusChangedAt: null,
            statusChangedByUserId: null,
          },
          {
            id: '99999999-9999-4999-8999-999999999999',
            collectionId: '44444444-4444-4444-8444-444444444444',
            stageId: null,
            memberId: '77777777-7777-4777-8777-777777777777',
            userId: testSession.user.id,
            amountMinor: 50000,
            paymentMethod: 'bank_transfer',
            paymentDate: '2026-11-05',
            status: 'pending',
            createdAt: '2026-11-05T10:00:00.000Z',
            createdByUserId: testSession.user.id,
            statusChangedAt: null,
            statusChangedByUserId: null,
          },
        ],
        unpaid: [{ stageId: null, dueDate: '2026-12-31', amountMinor: 50000 }],
      },
    ],
    ...overrides,
  };
}

function renderStatistics(statistics: MyStatistics, initialEntries = ['/statistics']) {
  const fetchMock = mockApiRoutes({
    'GET /users/me/statistics': () => jsonResponse(statistics),
  });
  const queryClient = createTestQueryClient();
  storeSession(queryClient, testSession);
  renderWithProviders(
    <Routes>
      <Route path="/statistics" element={<StatisticsPage />} />
    </Routes>,
    { queryClient, initialEntries },
  );
  return fetchMock;
}

describe('StatisticsPage', () => {
  it('shows confirmed total with explanation text', async () => {
    renderStatistics(testStatistics());
    await screen.findByText(/1 500,00/);
    expect(screen.getByText(/только подтверждённые взносы с датой оплаты/)).toBeInTheDocument();
    expect(screen.getByText(/не зависит от сроков отдельных этапов/)).toBeInTheDocument();
  });

  it('renders contribution statuses and unpaid obligations', async () => {
    renderStatistics(testStatistics());
    await screen.findByText('Подарок учителю');
    expect(screen.getByText('Подтверждён')).toBeInTheDocument();
    expect(screen.getByText('Заявлен')).toBeInTheDocument();
    expect(screen.getByText('Не оплачено:')).toBeInTheDocument();
    expect(screen.getAllByText(/500,00/).length).toBeGreaterThan(0);
  });

  it('requests statistics for the period from search params', async () => {
    const fetchMock = renderStatistics(testStatistics(), [
      '/statistics?from=2026-01-01&to=2026-06-30',
    ]);
    await screen.findByText('Подарок учителю');
    const requests = requestsTo(fetchMock, 'GET', '/users/me/statistics');
    expect(requests.length).toBeGreaterThan(0);
    const url = new URL(requests[0]?.url ?? '');
    expect(url.searchParams.get('from')).toBe('2026-01-01');
    expect(url.searchParams.get('to')).toBe('2026-06-30');
  });

  it('re-queries when the period changes', async () => {
    const user = userEvent.setup();
    const fetchMock = renderStatistics(testStatistics());
    await screen.findByText('Подарок учителю');
    const before = requestsTo(fetchMock, 'GET', '/users/me/statistics').length;
    const fromInput = screen.getByLabelText('С даты');
    fireEvent.change(fromInput, { target: { value: '2026-01-15' } });
    await waitFor(() => {
      expect(requestsTo(fetchMock, 'GET', '/users/me/statistics').length).toBeGreaterThan(before);
    });
  });

  it('shows empty state when no collections in period', async () => {
    renderStatistics(testStatistics({ collections: [], totalConfirmedAmountMinor: 0 }));
    await screen.findByText(/сборов не найдено/);
  });
});
