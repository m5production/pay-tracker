import type { Problem } from '@pay-tracker/contracts';

export class ApiProblemError extends Error {
  readonly problem: Problem | null;
  readonly status: number | undefined;

  constructor(problem: Problem | null, status: number | undefined) {
    super(problem?.detail ?? problem?.title ?? 'Не удалось выполнить запрос к серверу');
    this.name = 'ApiProblemError';
    this.problem = problem;
    this.status = status;
  }
}

function isProblem(value: unknown): value is Problem {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const candidate = value as Partial<Problem>;
  return (
    typeof candidate.type === 'string' &&
    typeof candidate.title === 'string' &&
    typeof candidate.status === 'number' &&
    typeof candidate.code === 'string'
  );
}

export function normalizeApiError(error: unknown, status?: number): ApiProblemError {
  if (error instanceof ApiProblemError) {
    return error;
  }

  if (isProblem(error)) {
    return new ApiProblemError(error, status ?? error.status);
  }

  return new ApiProblemError(null, status);
}

type ApiResult = {
  error?: unknown;
  response?: Response;
};

export function assertApiSuccess(result: ApiResult): void {
  if (result.error !== undefined) {
    throw normalizeApiError(result.error, result.response?.status);
  }
}

export function unwrapApiResult<TData>(
  result: ApiResult & {
    data?: TData;
  },
): NonNullable<TData> {
  assertApiSuccess(result);

  if (result.data === undefined) {
    throw new ApiProblemError(null, result.response?.status);
  }

  return result.data as NonNullable<TData>;
}

export function isApiProblemError(
  error: unknown,
  code?: Problem['code'],
): error is ApiProblemError {
  if (!(error instanceof ApiProblemError)) {
    return false;
  }

  return code === undefined || error.problem?.code === code;
}
