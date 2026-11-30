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

test('production requires TOKEN_ENCRYPTION_KEY', () => {
  assert.throws(
    () => loadConfig({ NODE_ENV: 'production' }),
    /TOKEN_ENCRYPTION_KEY is required in production/,
  );
});
