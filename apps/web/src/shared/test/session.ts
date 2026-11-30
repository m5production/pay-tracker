import type { SessionResponse } from '@pay-tracker/contracts';
import type { vi } from 'vitest';

export const testSession: SessionResponse = {
  user: {
    id: '11111111-1111-4111-8111-111111111111',
    displayName: 'Иван Иванов',
    email: 'ivan@example.com',
    role: 'user',
    status: 'active',
    createdAt: '2026-01-01T00:00:00.000Z',
    deletedAt: null,
    deletedByUserId: null,
  },
  csrfToken: 'csrf-token-for-test',
  expiresAt: '2026-01-01T12:00:00.000Z',
};

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': status === 204 ? 'application/json' : 'application/json' },
  });
}

export function problemResponse(status: number, code: string, detail = 'Test problem'): Response {
  return new Response(
    JSON.stringify({
      type: 'about:blank',
      title: 'Problem',
      status,
      code,
      detail,
    }),
    {
      status,
      headers: { 'Content-Type': 'application/problem+json' },
    },
  );
}

export function requestAt(fetchMock: ReturnType<typeof vi.fn<typeof fetch>>, index = 0): Request {
  const input = fetchMock.mock.calls[index]?.[0];
  if (input instanceof Request) {
    return input;
  }

  throw new TypeError('Expected generated client to pass a Request object');
}
