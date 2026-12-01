import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { storeSession } from '../entities/session';
import {
  adminSession,
  createTestQueryClient,
  renderWithProviders,
  testSession,
} from '../shared/test';
import { ProtectedShell } from './protected-shell';

function renderShell(session: typeof testSession) {
  const queryClient = createTestQueryClient();
  storeSession(queryClient, session);
  renderWithProviders(<ProtectedShell />, { queryClient });
}

describe('ProtectedShell', () => {
  it('shows admin navigation for an admin', () => {
    renderShell(adminSession);

    expect(screen.getByRole('link', { name: 'Пользователи' })).toHaveAttribute(
      'href',
      '/admin/users',
    );
    expect(screen.getByRole('link', { name: 'Приглашения' })).toHaveAttribute(
      'href',
      '/admin/invitations',
    );
  });

  it('hides admin navigation for regular users and moderators', () => {
    renderShell(testSession);
    expect(screen.queryByRole('link', { name: 'Пользователи' })).not.toBeInTheDocument();

    renderShell({ ...testSession, user: { ...testSession.user, role: 'moderator' } });
    expect(screen.queryByRole('link', { name: 'Приглашения' })).not.toBeInTheDocument();
  });
});
