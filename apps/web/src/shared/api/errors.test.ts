import { describe, expect, it } from 'vitest';

import { ApiProblemError, assertApiSuccess, unwrapApiResult } from './errors';

describe('API result helpers', () => {
  it('accepts a successful void operation without response data', () => {
    expect(() => assertApiSuccess({ response: new Response(null, { status: 204 }) })).not.toThrow();
  });

  it('still requires data for operations with a response body contract', () => {
    expect(() => unwrapApiResult({ response: new Response(null, { status: 200 }) })).toThrow(
      ApiProblemError,
    );
  });
});
