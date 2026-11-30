import assert from 'node:assert/strict';
import test from 'node:test';

import { InMemoryRateLimiter } from '../src/security/rate-limit.js';

test('password reset requests are limited per IP and window', () => {
  const limiter = new InMemoryRateLimiter();
  const now = 1_000_000;

  for (let attempt = 0; attempt < 10; attempt += 1) {
    assert.equal(
      limiter.consume('203.0.113.10', 'POST', '/api/v1/auth/password-reset/request', now).limited,
      false,
    );
  }

  const limited = limiter.consume(
    '203.0.113.10',
    'POST',
    '/api/v1/auth/password-reset/request',
    now,
  );
  assert.equal(limited.limited, true);
  assert.equal(limited.ruleName, 'password-reset-request');
  assert.equal(limited.retryAfterSeconds, 900);

  assert.equal(
    limiter.consume('203.0.113.11', 'POST', '/api/v1/auth/password-reset/request', now).limited,
    false,
  );
  assert.equal(
    limiter.consume(
      '203.0.113.10',
      'POST',
      '/api/v1/auth/password-reset/request',
      now + 15 * 60_000,
    ).limited,
    false,
  );
});

test('receipt upload limit does not consume the login bucket', () => {
  const limiter = new InMemoryRateLimiter();
  const now = 2_000_000;

  for (let attempt = 0; attempt < 30; attempt += 1) {
    assert.equal(
      limiter.consume('203.0.113.20', 'POST', '/api/v1/receipt-uploads', now).limited,
      false,
    );
  }

  assert.equal(limiter.consume('203.0.113.20', 'POST', '/api/v1/auth/login', now).limited, false);
});
