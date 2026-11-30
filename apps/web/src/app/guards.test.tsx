import { MantineProvider } from '@mantine/core';
import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

import { createTestQueryClient, jsonResponse, problemResponse, testSession } from '../shared/test';
import { PublicOnly, RequireAuth } from './guards';

function renderRouter(initialEntry: string, mode: 'private' | 'public') {
  const queryClient = createTestQueryClient();
  const router = createMemoryRouter(
    mode === 'private'
      ? [
          {
            element: <RequireAuth />,
            children: [{ path: '/profile', element: <div>protected content</div> }],
          },
          { path: '/login', element: <div>login screen</div> },
        ]
      : [
          {
            element: <PublicOnly />,
            children: [{ path: '/login', element: <div>login screen</div> }],
          },
          { path: '/', element: <div>home screen</div> },
        ],
    { initialEntries: [initialEntry] },
  );

  render(
    <MantineProvider>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </MantineProvider>,
  );
}

describe('route guards', () => {
  it('redirects to login when the session is expired or absent', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => problemResponse(401, 'unauthenticated')),
    );
    renderRouter('/profile', 'private');

    expect(await screen.findByText('login screen')).toBeInTheDocument();
    expect(screen.queryByText('protected content')).not.toBeInTheDocument();
  });

  it('renders protected content for an active session', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => jsonResponse(testSession)),
    );
    renderRouter('/profile', 'private');

    expect(await screen.findByText('protected content')).toBeInTheDocument();
  });

  it('redirects an authenticated user away from public auth pages', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => jsonResponse(testSession)),
    );
    renderRouter('/login', 'public');

    expect(await screen.findByText('home screen')).toBeInTheDocument();
    expect(screen.queryByText('login screen')).not.toBeInTheDocument();
  });
});
