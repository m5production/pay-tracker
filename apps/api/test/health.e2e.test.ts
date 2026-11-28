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
