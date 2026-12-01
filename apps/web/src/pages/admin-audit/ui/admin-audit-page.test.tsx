import type { AuditEvent } from '@pay-tracker/contracts';
import { screen } from '@testing-library/react';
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
  testSession,
} from '../../../shared/test';
import { AdminAuditPage } from './admin-audit-page';

function testAuditEvent(overrides: Partial<AuditEvent> = {}): AuditEvent {
  return {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    occurredAt: '2026-11-05T10:00:00.000Z',
    actorType: 'user',
    actorUserId: '11111111-1111-4111-8111-111111111111',
    eventType: 'collection.updated',
    objectType: 'collection',
    objectId: '44444444-4444-4444-8444-444444444444',
    collectionId: '44444444-4444-4444-8444-444444444444',
    before: { title: 'Старое название', passwordHash: 'secret' },
    after: { title: 'Новое название', passwordHash: 'secret2' },
    ipAddress: null,
    userAgent: null,
    ...overrides,
  };
}

function renderAudit(response: () => Response, session = adminSession) {
  const fetchMock = mockApiRoutes({
    'GET /audit/events': response,
  });
  const queryClient = createTestQueryClient();
  storeSession(queryClient, session);
  renderWithProviders(
    <Routes>
      <Route path="/admin/audit" element={<AdminAuditPage />} />
    </Routes>,
    { queryClient, initialEntries: ['/admin/audit'] },
  );
  return fetchMock;
}

describe('AdminAuditPage', () => {
  it('renders audit events with Russian labels and hides sensitive diff keys', async () => {
    renderAudit(() =>
      jsonResponse({ items: [testAuditEvent()], page: 1, pageSize: 20, totalItems: 1 }),
    );
    await screen.findByText('Изменение параметров сбора');
    expect(screen.getByText(/Старое название → Новое название/)).toBeInTheDocument();
    expect(screen.queryByText(/passwordHash/)).not.toBeInTheDocument();
    expect(screen.queryByText(/secret/)).not.toBeInTheDocument();
  });

  it('shows access error for non-admin user', async () => {
    renderAudit(() => problemResponse(403, 'forbidden'), testSession);
    await screen.findByText(/только администраторам/);
  });

  it('renders system actor as system', async () => {
    renderAudit(() =>
      jsonResponse({
        items: [
          testAuditEvent({
            actorType: 'system',
            actorUserId: null,
            eventType: 'collection.completed',
          }),
        ],
        page: 1,
        pageSize: 20,
        totalItems: 1,
      }),
    );
    await screen.findByText('Сбор завершён');
    expect(screen.getByText('Система')).toBeInTheDocument();
  });
});
