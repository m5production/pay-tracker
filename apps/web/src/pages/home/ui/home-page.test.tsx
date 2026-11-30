import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { HomePage } from './home-page';

function renderHomePage() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });

  return render(
    <MantineProvider>
      <QueryClientProvider client={queryClient}>
        <HomePage />
      </QueryClientProvider>
    </MantineProvider>,
  );
}

describe('HomePage', () => {
  it('shows the current user from the active session', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(
        async () =>
          new Response(
            JSON.stringify({
              user: {
                id: '11111111-1111-4111-8111-111111111111',
                displayName: 'Иван Иванов',
                email: 'ivan@example.com',
                role: 'admin',
                status: 'active',
                createdAt: '2026-01-01T00:00:00.000Z',
                deletedAt: null,
                deletedByUserId: null,
              },
              csrfToken: 'csrf-token-for-test',
              expiresAt: '2026-01-01T12:00:00.000Z',
            }),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            },
          ),
      ),
    );

    renderHomePage();

    expect(
      await screen.findByText('Вы вошли как Иван Иванов (ivan@example.com).'),
    ).toBeInTheDocument();
  });
});
