import assert from 'node:assert/strict';
import { test } from 'node:test';

import { hashPassword, verifyPassword } from '../src/security/password-hash.js';

test('password hash uses Argon2id and verifies only the original password', async () => {
  const encoded = await hashPassword('correct horse battery staple');

  assert.match(encoded, /^\$argon2id\$v=19\$m=65536,t=3,p=4\$/u);
  assert.equal(await verifyPassword('correct horse battery staple', encoded), true);
  assert.equal(await verifyPassword('wrong password', encoded), false);
  assert.equal(await verifyPassword('correct horse battery staple', 'not-a-hash'), false);
});
