import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { BootstrapAdminService } from '../src/bootstrap/bootstrap-admin.service.js';
import type { AppConfig } from '../src/config/app-config.js';
import { DatabaseService } from '../src/database/database.service.js';
import { UnitOfWorkService } from '../src/database/unit-of-work.service.js';
import { type PrismaClient, UserRole, UserStatus } from '../src/generated/prisma/client.js';
import { verifyPassword } from '../src/security/password-hash.js';

const databaseUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
const maybeTest = databaseUrl ? test : test.skip;

let database: DatabaseService;
let service: BootstrapAdminService;
let client: PrismaClient;

before(() => {
  if (!databaseUrl) {
    return;
  }

  const config: AppConfig = {
    NODE_ENV: 'test',
    HOST: '127.0.0.1',
    PORT: 8000,
    DATABASE_URL: databaseUrl,
    WEB_ORIGIN: 'http://localhost:5173',
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: 1025,
    SMTP_SECURE: false,
    SMTP_FROM: 'Pay Tracker <noreply@example.com>',
    S3_ENDPOINT: 'http://127.0.0.1:9000',
    S3_REGION: 'us-east-1',
    S3_BUCKET: 'pay-tracker-receipts-test',
    S3_ACCESS_KEY: 'pay_tracker_dev',
    S3_SECRET_KEY: 'pay_tracker_dev_password',
    LOG_LEVEL: 'silent',
  };
  database = new DatabaseService(config);
  service = new BootstrapAdminService(new UnitOfWorkService(database));
  client = database.getClient();
});

after(async () => {
  await database?.onModuleDestroy();
});

maybeTest('bootstrap creates the first active admin once and records sanitized audit', async () => {
  const suffix = randomUUID();
  const email = `bootstrap-${suffix}@example.test`;
  const password = `bootstrap-password-${suffix}`;
  const hadActiveAdmin = Boolean(
    await client.user.findFirst({
      where: { role: UserRole.admin, status: UserStatus.active, deletedAt: null },
      select: { id: true },
    }),
  );

  const firstResult = await service.run({
    BOOTSTRAP_ADMIN_EMAIL: email,
    BOOTSTRAP_ADMIN_DISPLAY_NAME: 'Bootstrap Admin',
    BOOTSTRAP_ADMIN_PASSWORD: password,
  });

  assert.equal(firstResult, hadActiveAdmin ? 'already_exists' : 'created');

  const user = await client.user.findFirst({
    where: { email: { equals: email, mode: 'insensitive' } },
  });

  if (!hadActiveAdmin) {
    assert.ok(user);
    assert.equal(user.role, UserRole.admin);
    assert.equal(user.status, UserStatus.active);
    assert.ok(user.passwordHash);
    assert.notEqual(user.passwordHash, password);
    assert.equal(await verifyPassword(password, user.passwordHash), true);

    const auditEvent = await client.auditEvent.findFirst({
      where: { eventType: 'user.bootstrap_created', objectId: user.id },
    });
    assert.ok(auditEvent);
    assert.equal(JSON.stringify(auditEvent.after).includes(password), false);
    assert.equal(JSON.stringify(auditEvent.after).includes('passwordHash'), false);
  } else {
    assert.equal(user, null);
  }

  const secondEmail = `bootstrap-second-${suffix}@example.test`;
  const secondResult = await service.run({
    BOOTSTRAP_ADMIN_EMAIL: secondEmail,
    BOOTSTRAP_ADMIN_DISPLAY_NAME: 'Second Bootstrap Admin',
    BOOTSTRAP_ADMIN_PASSWORD: password,
  });

  assert.equal(secondResult, 'already_exists');
  assert.equal(
    await client.user.count({ where: { email: { equals: secondEmail, mode: 'insensitive' } } }),
    0,
  );
});
