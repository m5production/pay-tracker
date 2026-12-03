import type { CollectionDetails, ContributionDetails, Member } from '@pay-tracker/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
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
} from '../../../shared/test';
import { CollectionPage } from './collection-page';

const collectionPath = `/collections/${testCollection().id}`;

function testMember(overrides: Partial<Member> = {}): Member {
  return {
    id: '77777777-7777-4777-8777-777777777777',
    collectionId: testCollection().id,
    user: {
      id: testSession.user.id,
      displayName: 'Иван Иванов',
      email: 'ivan@example.com',
      role: 'user',
      status: 'active',
      createdAt: '2026-01-01T00:00:00.000Z',
      deletedAt: null,
      deletedByUserId: null,
    },
    status: 'active',
    startStageId: null,
    createdAt: '2026-02-01T09:00:00.000Z',
    removedAt: null,
    removedByUserId: null,
    ...overrides,
  };
}

function testContribution(overrides: Partial<ContributionDetails> = {}): ContributionDetails {
  return {
    id: '88888888-8888-4888-8888-888888888888',
    collectionId: testCollection().id,
    stageId: null,
    memberId: testMember().id,
    userId: testSession.user.id,
    amountMinor: 50000,
    paymentMethod: 'bank_transfer',
    paymentDate: '2026-03-05',
    status: 'pending',
    receipt: null,
    createdAt: '2026-03-05T10:00:00.000Z',
    createdByUserId: testSession.user.id,
    statusChangedAt: null,
    statusChangedByUserId: null,
    notes: [],
    ...overrides,
  };
}

function activeCollection(overrides: Partial<CollectionDetails> = {}): CollectionDetails {
  // collection window must contain "today" — use wide window
  return testCollection({
    status: 'active',
    startDate: '2020-01-01',
    endDate: '2099-12-31',
    members: [testMember()],
    contributions: [],
    ...overrides,
  });
}

function renderPage(
  collection: CollectionDetails,
  handlers: Record<string, (request: Request) => Response | Promise<Response>> = {},
  session = testSession,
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

describe('ContributionManager', () => {
  it('renders contribution statuses with Russian labels', async () => {
    renderPage(
      activeCollection({
        contributions: [
          testContribution({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', status: 'pending' }),
          testContribution({ id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', status: 'confirmed' }),
          testContribution({ id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', status: 'rejected' }),
          testContribution({ id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', status: 'revoked' }),
        ],
      }),
    );
    await screen.findByText('Заявлен');
    expect(screen.getByText('Подтверждён')).toBeInTheDocument();
    expect(screen.getByText('Отклонён')).toBeInTheDocument();
    expect(screen.getByText('Отменён')).toBeInTheDocument();
  });

  it('participant claim uploads receipt first and sends Idempotency-Key', async () => {
    const user = userEvent.setup();
    const fetchMock = renderPage(activeCollection(), {
      'POST /receipt-uploads': async () =>
        jsonResponse(
          {
            receiptUploadId: '99999999-9999-4999-8999-999999999999',
            fileName: 'receipt.png',
            sizeBytes: 4,
            contentType: 'image/png',
            expiresAt: '2026-03-05T11:00:00.000Z',
          },
          201,
        ),
      [`POST ${collectionPath}/contributions`]: async () => jsonResponse(testContribution(), 201),
    });
    await screen.findByText('Взносов пока нет');
    await user.click(screen.getByRole('button', { name: 'Оплатил' }));
    const dialog = await screen.findByRole('dialog');
    const file = new File(['1234'], 'receipt.png', { type: 'image/png' });
    const fileInput = dialog.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(fileInput, file);
    await user.click(within(dialog).getByRole('button', { name: 'Отправить заявку' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    const uploads = requestsTo(fetchMock, 'POST', '/receipt-uploads');
    expect(uploads).toHaveLength(1);
    const creates = requestsTo(fetchMock, 'POST', `${collectionPath}/contributions`);
    expect(creates).toHaveLength(1);
    expect(creates[0]?.headers.get('idempotency-key')).toBeTruthy();
    const body = await creates[0]?.clone().json();
    expect(body.receiptUploadId).toBe('99999999-9999-4999-8999-999999999999');
    expect(body.paymentMethod).toBe('bank_transfer');
  });

  it('does not repeat receipt upload when create contribution is retried after CSRF refresh', async () => {
    const user = userEvent.setup();
    const refreshedSession = { ...testSession, csrfToken: 'refreshed-csrf-token' };
    let createAttempts = 0;
    const fetchMock = renderPage(activeCollection(), {
      'GET /auth/session': () => jsonResponse(refreshedSession),
      'POST /receipt-uploads': async () =>
        jsonResponse(
          {
            receiptUploadId: '99999999-9999-4999-8999-999999999999',
            fileName: 'receipt.png',
            sizeBytes: 4,
            contentType: 'image/png',
            expiresAt: '2026-03-05T11:00:00.000Z',
          },
          201,
        ),
      [`POST ${collectionPath}/contributions`]: async () => {
        createAttempts += 1;
        if (createAttempts === 1) return problemResponse(403, 'csrf_token_invalid');
        return jsonResponse(testContribution(), 201);
      },
    });
    await screen.findByText('Взносов пока нет');
    await user.click(screen.getByRole('button', { name: 'Оплатил' }));
    const dialog = await screen.findByRole('dialog');
    const file = new File(['1234'], 'receipt.png', { type: 'image/png' });
    const fileInput = dialog.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(fileInput, file);
    await user.click(within(dialog).getByRole('button', { name: 'Отправить заявку' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    expect(requestsTo(fetchMock, 'POST', '/receipt-uploads')).toHaveLength(1);
    expect(requestsTo(fetchMock, 'GET', '/auth/session')).toHaveLength(1);
    const creates = requestsTo(fetchMock, 'POST', `${collectionPath}/contributions`);
    expect(creates).toHaveLength(2);
    expect(creates[0]?.headers.get('X-CSRF-Token')).toBe(testSession.csrfToken);
    expect(creates[1]?.headers.get('X-CSRF-Token')).toBe('refreshed-csrf-token');
    expect(creates[1]?.headers.get('idempotency-key')).toBe(
      creates[0]?.headers.get('idempotency-key'),
    );
  });

  it('retry after failure reuses the same Idempotency-Key', async () => {
    const user = userEvent.setup();
    let attempts = 0;
    const fetchMock = renderPage(activeCollection({ requireReceipt: false }), {
      [`POST ${collectionPath}/contributions`]: async () => {
        attempts += 1;
        if (attempts === 1) return problemResponse(500, 'internal_error');
        return jsonResponse(testContribution(), 201);
      },
    });
    await screen.findByText('Взносов пока нет');
    await user.click(screen.getByRole('button', { name: 'Оплатил' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Отправить заявку' }));
    await within(dialog).findByText(/не удалась/i);
    await user.click(within(dialog).getByRole('button', { name: 'Отправить заявку' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    const creates = requestsTo(fetchMock, 'POST', `${collectionPath}/contributions`);
    expect(creates).toHaveLength(2);
    const firstKey = creates[0]?.headers.get('idempotency-key');
    expect(creates[1]?.headers.get('idempotency-key')).toBe(firstKey);
  });

  it('rejects oversized or wrong-type receipt on the client', async () => {
    const user = userEvent.setup();
    const fetchMock = renderPage(activeCollection({ requireReceipt: false }), {
      [`POST ${collectionPath}/contributions`]: async () => jsonResponse(testContribution(), 201),
    });
    await screen.findByText('Взносов пока нет');
    await user.click(screen.getByRole('button', { name: 'Оплатил' }));
    const dialog = await screen.findByRole('dialog');
    const fileInput = dialog.querySelector('input[type="file"]') as HTMLInputElement;
    // bypass the accept attribute filter (jsdom/RTL may honour it) to exercise client validation
    fireEvent.change(fileInput, {
      target: { files: [new File(['x'], 'doc.txt', { type: 'text/plain' })] },
    });
    await user.click(within(dialog).getByRole('button', { name: 'Отправить заявку' }));
    await waitFor(() =>
      expect(
        within(dialog).getAllByText('Допустимы только JPG, PNG, HEIC или PDF').length,
      ).toBeGreaterThan(0),
    );
    expect(requestsTo(fetchMock, 'POST', `${collectionPath}/contributions`)).toHaveLength(0);
    const big = new File([new Uint8Array(11 * 1024 * 1024)], 'big.png', { type: 'image/png' });
    fireEvent.change(fileInput, { target: { files: [big] } });
    await user.click(within(dialog).getByRole('button', { name: 'Отправить заявку' }));
    await waitFor(() => expect(within(dialog).getAllByText(/10 МБ/).length).toBeGreaterThan(0));
    expect(requestsTo(fetchMock, 'POST', `${collectionPath}/contributions`)).toHaveLength(0);
  });

  it('moderator sees confirm and reject actions and confirm hits the API', async () => {
    const user = userEvent.setup();
    const contribution = testContribution();
    const fetchMock = renderPage(
      activeCollection({ contributions: [contribution] }),
      {
        [`POST /contributions/${contribution.id}/confirm`]: async () =>
          jsonResponse({ ...contribution, status: 'confirmed' }),
      },
      adminSession,
    );
    await screen.findByText('Заявлен');
    await user.click(screen.getByRole('button', { name: 'Подтвердить' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Подтвердить' }));
    await waitFor(() => {
      expect(
        requestsTo(fetchMock, 'POST', `/contributions/${contribution.id}/confirm`),
      ).toHaveLength(1);
    });
  });

  it('refreshes CSRF and retries contribution confirmation once', async () => {
    const user = userEvent.setup();
    const contribution = testContribution();
    const refreshedAdminSession = { ...adminSession, csrfToken: 'refreshed-csrf-token' };
    let confirmAttempts = 0;
    const fetchMock = renderPage(
      activeCollection({ contributions: [contribution] }),
      {
        'GET /auth/session': () => jsonResponse(refreshedAdminSession),
        [`POST /contributions/${contribution.id}/confirm`]: async () => {
          confirmAttempts += 1;
          if (confirmAttempts === 1) return problemResponse(403, 'csrf_token_invalid');
          return jsonResponse({ ...contribution, status: 'confirmed' });
        },
      },
      adminSession,
    );
    await screen.findByText('Заявлен');
    await user.click(screen.getByRole('button', { name: 'Подтвердить' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Подтвердить' }));

    await waitFor(() => {
      expect(
        requestsTo(fetchMock, 'POST', `/contributions/${contribution.id}/confirm`),
      ).toHaveLength(2);
    });
    expect(requestsTo(fetchMock, 'GET', '/auth/session')).toHaveLength(1);
    const confirms = requestsTo(fetchMock, 'POST', `/contributions/${contribution.id}/confirm`);
    expect(confirms[0]?.headers.get('X-CSRF-Token')).toBe(adminSession.csrfToken);
    expect(confirms[1]?.headers.get('X-CSRF-Token')).toBe('refreshed-csrf-token');
  });

  it('participant does not see review actions but can revoke own pending claim', async () => {
    const user = userEvent.setup();
    const contribution = testContribution();
    const fetchMock = renderPage(activeCollection({ contributions: [contribution] }), {
      [`POST /contributions/${contribution.id}/revoke`]: async () =>
        jsonResponse({ ...contribution, status: 'revoked' }),
    });
    await screen.findByText('Заявлен');
    expect(screen.queryByRole('button', { name: 'Подтвердить' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Отклонить' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Отозвать' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Отозвать' }));
    await waitFor(() => {
      expect(
        requestsTo(fetchMock, 'POST', `/contributions/${contribution.id}/revoke`),
      ).toHaveLength(1);
    });
  });

  it('rejection sends reason as note payload', async () => {
    const user = userEvent.setup();
    const contribution = testContribution();
    const fetchMock = renderPage(
      activeCollection({ contributions: [contribution] }),
      {
        [`POST /contributions/${contribution.id}/reject`]: async () =>
          jsonResponse({ ...contribution, status: 'rejected' }),
      },
      adminSession,
    );
    await screen.findByText('Заявлен');
    await user.click(screen.getByRole('button', { name: 'Отклонить' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Причина/), 'Нет такого перевода');
    await user.click(within(dialog).getByRole('button', { name: 'Отклонить' }));
    await waitFor(() => {
      expect(
        requestsTo(fetchMock, 'POST', `/contributions/${contribution.id}/reject`),
      ).toHaveLength(1);
    });
    const rejectRequests = requestsTo(
      fetchMock,
      'POST',
      `/contributions/${contribution.id}/reject`,
    );
    const body = await rejectRequests[0]?.clone().json();
    expect(body.reason).toBe('Нет такого перевода');
  });

  it('renders notes and creates a new note', async () => {
    const user = userEvent.setup();
    const contribution = testContribution({
      notes: [
        {
          id: 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa',
          contributionId: testContribution().id,
          body: 'Проверьте реквизиты',
          authorUserId: '33333333-3333-4333-8333-333333333333',
          createdAt: '2026-03-05T10:00:00.000Z',
          updatedAt: '2026-03-05T10:00:00.000Z',
          deletedAt: null,
        },
      ],
    });
    const fetchMock = renderPage(activeCollection({ contributions: [contribution] }), {
      [`POST /contributions/${contribution.id}/notes`]: async () => jsonResponse({}, 201),
    });
    await screen.findByText('Проверьте реквизиты');
    await user.click(screen.getByRole('button', { name: 'Добавить комментарий' }));
    await user.type(screen.getByPlaceholderText('Комментарий к взносу'), 'Уточнение');
    await user.click(screen.getByRole('button', { name: 'Добавить' }));
    await waitFor(() => {
      expect(requestsTo(fetchMock, 'POST', `/contributions/${contribution.id}/notes`)).toHaveLength(
        1,
      );
    });
  });

  it('hides notes block entirely when notes are not in projection', async () => {
    const contribution = testContribution();
    delete contribution.notes;
    renderPage(activeCollection({ contributions: [contribution] }));
    await screen.findByText('Заявлен');
    expect(screen.queryByRole('button', { name: 'Добавить комментарий' })).not.toBeInTheDocument();
  });

  it('hides receipt cell when receipt metadata is not in projection', async () => {
    const contribution = testContribution();
    delete contribution.receipt;
    renderPage(activeCollection({ contributions: [contribution] }));
    await screen.findByText('Заявлен');
    expect(screen.queryByRole('button', { name: 'Заменить' })).not.toBeInTheDocument();
  });
});
