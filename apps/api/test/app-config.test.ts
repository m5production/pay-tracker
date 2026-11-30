import assert from 'node:assert/strict';
import test from 'node:test';

import { loadConfig } from '../src/config/app-config.js';

test('loadConfig uses safe local defaults', () => {
  const config = loadConfig({});

  assert.equal(config.HOST, '0.0.0.0');
  assert.equal(config.PORT, 8000);
  assert.equal(config.WEB_ORIGIN, 'http://localhost:5173');
});

test('loadConfig rejects an invalid port', () => {
  assert.throws(() => loadConfig({ PORT: '70000' }), /Invalid environment configuration/);
});

test('production requires explicitly configured secrets and receipt storage', () => {
  assert.throws(
    () => loadConfig({ NODE_ENV: 'production' }),
    /must be configured explicitly in production/,
  );
});

test('production rejects an invalid token encryption key and insecure web origin', () => {
  const productionEnv = {
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://pay_tracker:secret@db.example.com:5432/pay_tracker',
    WEB_ORIGIN: 'https://pay-tracker.example.com',
    SMTP_HOST: 'smtp.example.com',
    SMTP_PORT: '465',
    SMTP_FROM: 'Pay Tracker <noreply@example.com>',
    TOKEN_ENCRYPTION_KEY: Buffer.alloc(32).toString('base64'),
    S3_ENDPOINT: 'https://storage.example.com',
    S3_REGION: 'ru-central1',
    S3_BUCKET: 'receipts',
    S3_ACCESS_KEY: 'access-key',
    S3_SECRET_KEY: 'secret-key',
  };

  assert.doesNotThrow(() => loadConfig(productionEnv));
  assert.throws(
    () =>
      loadConfig({ ...productionEnv, TOKEN_ENCRYPTION_KEY: Buffer.alloc(16).toString('base64') }),
    /base64-encoded 32-byte key/,
  );
  assert.throws(
    () => loadConfig({ ...productionEnv, WEB_ORIGIN: 'http://pay-tracker.example.com' }),
    /WEB_ORIGIN must use https/,
  );
});
