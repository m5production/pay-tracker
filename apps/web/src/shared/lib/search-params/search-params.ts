export const DEFAULT_PAGE_SIZE = 20;

export function readPageParam(params: URLSearchParams): number {
  const page = Number(params.get('page'));
  return Number.isInteger(page) && page >= 1 ? page : 1;
}

export function readEnumParam<TValue extends string>(
  params: URLSearchParams,
  name: string,
  allowed: readonly TValue[],
): TValue | undefined {
  const value = params.get(name);
  return allowed.find((candidate) => candidate === value);
}

export function readTextParam(params: URLSearchParams, name: string): string | undefined {
  const value = params.get(name)?.trim();
  return value ? value : undefined;
}

export function withParam(
  params: URLSearchParams,
  name: string,
  value: string | number | undefined,
): URLSearchParams {
  const next = new URLSearchParams(params);
  if (value === undefined || value === '') {
    next.delete(name);
  } else {
    next.set(name, String(value));
  }
  if (name !== 'page') {
    next.delete('page');
  }

  return next;
}
