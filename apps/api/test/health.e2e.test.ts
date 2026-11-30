import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import type { NestFastifyApplication } from '@nestjs/platform-fastify';

import { createApiApp } from '../src/app.js';

let app: NestFastifyApplication;
let originalDatabaseUrl: string | undefined;

before(async () => {
  originalDatabaseUrl = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL;
  process.env.NODE_ENV = 'test';
  process.env.LOG_LEVEL = 'silent';

  app = await createApiApp();
  await app.init();
});

after(async () => {
  await app.close();

  if (originalDatabaseUrl === undefined) {
    delete process.env.DATABASE_URL;
  } else {
    process.env.DATABASE_URL = originalDatabaseUrl;
  }
});

test('liveness returns the contract response', async () => {
  const response = await app.inject({
    method: 'GET',
    url: '/api/v1/health/live',
  });

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), { status: 'ok' });
});

test('readiness returns problem details when the database is not configured', async () => {
  const response = await app.inject({
    method: 'GET',
    url: '/api/v1/health/ready',
  });

  assert.equal(response.statusCode, 503);
  assert.match(String(response.headers['content-type']), /application\/problem\+json/);
  assert.deepEqual(response.json(), {
    type: 'urn:problem:readiness_check_failed',
    title: 'Service Unavailable',
    status: 503,
    code: 'readiness_check_failed',
    detail: 'API dependencies are not ready',
  });
});

test('security headers and restricted CORS origin are applied', async () => {
  const response = await app.inject({
    method: 'GET',
    url: '/api/v1/health/live',
    headers: { origin: 'http://localhost:5173' },
  });

  assert.equal(response.statusCode, 200);
  assert.equal(response.headers['x-content-type-options'], 'nosniff');
  assert.ok(response.headers['x-frame-options']);
  assert.equal(response.headers['access-control-allow-origin'], 'http://localhost:5173');

  const preflight = await app.inject({
    method: 'OPTIONS',
    url: '/api/v1/auth/login',
    headers: {
      origin: 'http://localhost:5173',
      'access-control-request-method': 'POST',
    },
  });
  assert.equal(preflight.statusCode, 204);
  assert.equal(preflight.headers['access-control-allow-origin'], 'http://localhost:5173');

  const disallowed = await app.inject({
    method: 'GET',
    url: '/api/v1/health/live',
    headers: { origin: 'https://attacker.example' },
  });
  assert.equal(disallowed.headers['access-control-allow-origin'], 'http://localhost:5173');
  assert.notEqual(disallowed.headers['access-control-allow-origin'], 'https://attacker.example');
});

test('password reset endpoint returns problem details when rate limited', async () => {
  let lastStatusCode = 0;
  for (let attempt = 0; attempt < 11; attempt += 1) {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/password-reset/request',
      payload: { email: 'not-an-email' },
    });
    lastStatusCode = response.statusCode;

    if (attempt === 10) {
      assert.equal(response.statusCode, 429);
      assert.match(String(response.headers['content-type']), /application\/problem\+json/);
      assert.ok(Number(response.headers['retry-after']) > 0);
      assert.deepEqual(response.json(), {
        type: 'urn:problem:rate_limited',
        title: 'Too Many Requests',
        status: 429,
        code: 'rate_limited',
        detail: 'Too many requests',
      });
    }
  }

  assert.equal(lastStatusCode, 429);
});

test('client IP for rate limiting is trusted only behind a private proxy peer', async () => {
  const forwardedFor = '198.51.100.77';
  let proxiedStatusCode = 0;
  for (let attempt = 0; attempt < 11; attempt += 1) {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/password-reset/request',
      remoteAddress: '127.0.0.1',
      headers: { 'x-forwarded-for': forwardedFor },
      payload: { email: 'not-an-email' },
    });
    proxiedStatusCode = response.statusCode;
  }
  assert.equal(proxiedStatusCode, 429);

  const directPublicPeer = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/password-reset/request',
    remoteAddress: '8.8.8.8',
    headers: { 'x-forwarded-for': forwardedFor },
    payload: { email: 'not-an-email' },
  });
  assert.equal(directPublicPeer.statusCode, 400);
});

test('internal errors use generic problem details and do not echo secrets', async () => {
  const password = 'super-secret-password-for-error-test';
  const response = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email: 'missing-user@example.test', password },
  });

  assert.equal(response.statusCode, 500);
  assert.match(String(response.headers['content-type']), /application\/problem\+json/);
  assert.deepEqual(response.json(), {
    type: 'urn:problem:internal_error',
    title: 'Internal Server Error',
    status: 500,
    code: 'internal_error',
  });
  assert.equal(response.body.includes(password), false);
});
