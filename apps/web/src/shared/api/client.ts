import { client } from '@pay-tracker/contracts/client';

let csrfToken: string | undefined;

export function setCsrfToken(token: string): void {
  csrfToken = token;
}

export function clearCsrfToken(): void {
  csrfToken = undefined;
}

const apiBaseUrl =
  typeof window !== 'undefined' && window.location.origin
    ? new URL('/api/v1', window.location.origin).toString()
    : 'http://127.0.0.1:8000/api/v1';

client.setConfig({
  baseUrl: apiBaseUrl,
  credentials: 'include',
  auth: (auth) => {
    if (auth.name === 'X-CSRF-Token') {
      return csrfToken;
    }

    return undefined;
  },
});

export const apiClient = client;
