import { describe, expect, it } from 'vitest';

import { readEnumParam, readPageParam, readTextParam, withParam } from './search-params';

describe('search params helpers', () => {
  it('reads only positive integer pages', () => {
    expect(readPageParam(new URLSearchParams('page=3'))).toBe(3);
    expect(readPageParam(new URLSearchParams('page=0'))).toBe(1);
    expect(readPageParam(new URLSearchParams('page=abc'))).toBe(1);
    expect(readPageParam(new URLSearchParams())).toBe(1);
  });

  it('accepts only allowed enum values and non-blank text', () => {
    const params = new URLSearchParams('role=admin&status=unknown&query=%20%20');
    expect(readEnumParam(params, 'role', ['user', 'admin'] as const)).toBe('admin');
    expect(readEnumParam(params, 'status', ['active'] as const)).toBeUndefined();
    expect(readTextParam(params, 'query')).toBeUndefined();
  });

  it('resets the page when a filter changes and removes empty values', () => {
    const params = new URLSearchParams('page=4&role=admin');
    expect(withParam(params, 'role', undefined).toString()).toBe('');
    expect(withParam(params, 'status', 'active').toString()).toBe('role=admin&status=active');
    expect(withParam(params, 'page', 2).toString()).toBe('page=2&role=admin');
  });
});
