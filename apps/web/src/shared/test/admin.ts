import type { Invitation, SessionResponse, User } from '@pay-tracker/contracts';

import { testSession } from './session';

export const adminSession: SessionResponse = {
  ...testSession,
  user: { ...testSession.user, role: 'admin' },
};

export function testUser(overrides: Partial<User> = {}): User {
  return {
    id: '22222222-2222-4222-8222-222222222222',
    displayName: 'Мария Смирнова',
    email: 'maria@example.com',
    role: 'user',
    status: 'active',
    createdAt: '2026-02-01T09:00:00.000Z',
    deletedAt: null,
    deletedByUserId: null,
    ...overrides,
  };
}

export function testInvitation(overrides: Partial<Invitation> = {}): Invitation {
  return {
    id: '33333333-3333-4333-8333-333333333333',
    email: 'new@example.com',
    displayName: 'Новый участник',
    status: 'active',
    createdAt: '2026-02-01T09:00:00.000Z',
    expiresAt: '2026-02-08T09:00:00.000Z',
    lastSentAt: '2026-02-01T09:00:00.000Z',
    usedAt: null,
    revokedAt: null,
    ...overrides,
  };
}

export function page<T>(items: T[], totalItems = items.length, pageNumber = 1) {
  return { items, page: pageNumber, pageSize: 20, totalItems };
}
