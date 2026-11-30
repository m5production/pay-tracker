import { normalizeApiError } from './errors';

export function logApiError(error: unknown): void {
  const normalized = normalizeApiError(error);
  const status = normalized.status ?? normalized.problem?.status;

  if (status !== undefined && status < 500) {
    return;
  }

  console.error('[api] request failed', {
    code: normalized.problem?.code ?? 'unexpected_error',
    status: status ?? null,
  });
}
