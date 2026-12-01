import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createApiApp } from '../src/app.js';
import { DatabaseService } from '../src/database/database.service.js';
import {
  ContributionStatus,
  MemberStatus,
  PaymentMethod,
  type PrismaClient,
  UserRole,
  UserStatus,
} from '../src/generated/prisma/client.js';
import { hashPassword } from '../src/security/password-hash.js';
import { createTestConfig } from './test-config.js';

const databaseUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
const maybeTest = databaseUrl ? test : test.skip;
const DAY = 86_400_000;
let app: NestFastifyApplication;
let database: DatabaseService;
let client: PrismaClient;
let originalDatabaseUrl: string | undefined;

function day(offset: number) {
  return new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);
}
function cookie(header: string | string[] | undefined) {
  const first = Array.isArray(header) ? header[0] : header;
  assert.ok(first);
  const value = first.split(';')[0];
  assert.ok(value);
  return value;
}
async function user(email: string, password: string, role: UserRole = UserRole.user) {
  return client.user.create({
    data: {
      email,
      displayName: email,
      passwordHash: await hashPassword(password),
      role,
      status: UserStatus.active,
    },
  });
}
async function login(email: string, password: string) {
  const response = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email, password },
  });
  assert.equal(response.statusCode, 200);
  return {
    cookie: cookie(response.headers['set-cookie']),
    csrf: response.json().csrfToken as string,
  };
}
async function mutate(
  method: 'POST' | 'PATCH' | 'DELETE',
  url: string,
  auth: { cookie: string; csrf: string },
  payload?: unknown,
) {
  return app.inject({
    method,
    url,
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrf },
    ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }),
  });
}

before(async () => {
  if (!databaseUrl) return;
  originalDatabaseUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = databaseUrl;
  process.env.NODE_ENV = 'test';
  process.env.LOG_LEVEL = 'silent';
  const config = createTestConfig(databaseUrl);
  database = new DatabaseService(config);
  client = database.getClient();
  app = await createApiApp(config);
  await app.init();
});
after(async () => {
  await app?.close();
  await database?.onModuleDestroy();
  if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = originalDatabaseUrl;
});

maybeTest('member add, startStage rules, remove and restore work with audit', async () => {
  const suffix = randomUUID();
  const password = `password-${suffix}`;
  const admin = await user(`members-admin-${suffix}@example.test`, password, UserRole.admin);
  const memberUser = await user(`members-user-${suffix}@example.test`, password);
  const auth = await login(admin.email, password);
  const memberAuth = await login(memberUser.email, password);

  const create = await mutate('POST', '/api/v1/collections', auth, {
    title: 'Members staged',
    goal: 'Goal',
    description: '',
    startDate: day(0),
    endDate: day(20),
    type: 'staged',
    amountType: 'fixed',
    memberUserIds: [admin.id],
    stages: [
      { endDate: day(1), fixedAmountMinor: 100 },
      { endDate: day(20), fixedAmountMinor: 200 },
    ],
  });
  assert.equal(create.statusCode, 201, create.body);
  const collectionId = create.json().id as string;
  const stages = create.json().stages as { id: string }[];

  const selfJoin = await mutate('POST', `/api/v1/collections/${collectionId}/members`, memberAuth, {
    userId: memberUser.id,
  });
  assert.equal(selfJoin.statusCode, 403);

  const add = await mutate('POST', `/api/v1/collections/${collectionId}/members`, auth, {
    userId: memberUser.id,
  });
  assert.equal(add.statusCode, 201, add.body);
  assert.equal(add.json().startStageId, stages[0]?.id);
  const memberId = add.json().id as string;

  const duplicate = await mutate('POST', `/api/v1/collections/${collectionId}/members`, auth, {
    userId: memberUser.id,
  });
  assert.equal(duplicate.statusCode, 409);
  assert.equal(duplicate.json().code, 'member_already_exists');

  const firstStage = stages[0]?.id;
  const secondStage = stages[1]?.id;
  assert.ok(firstStage);
  assert.ok(secondStage);
  await client.contribution.create({
    data: {
      collectionId,
      stageId: firstStage,
      memberId,
      userId: memberUser.id,
      amountMinor: 100,
      paymentMethod: PaymentMethod.bank_transfer,
      paymentDate: new Date(`${day(0)}T00:00:00.000Z`),
      status: ContributionStatus.confirmed,
      createdByUserId: admin.id,
      idempotencyKey: randomUUID(),
    },
  });
  const invalidStageMove = await mutate(
    'PATCH',
    `/api/v1/collections/${collectionId}/members/${memberId}`,
    auth,
    {
      startStageId: secondStage,
    },
  );
  assert.equal(invalidStageMove.statusCode, 409);
  assert.equal(invalidStageMove.json().code, 'member_has_active_contribution');

  const remove = await mutate(
    'DELETE',
    `/api/v1/collections/${collectionId}/members/${memberId}`,
    auth,
  );
  assert.equal(remove.statusCode, 204, remove.body);
  const removed = await client.collectionMember.findUniqueOrThrow({ where: { id: memberId } });
  assert.equal(removed.status, MemberStatus.removed);
  assert.equal(removed.removedByUserId, admin.id);

  const restore = await mutate(
    'POST',
    `/api/v1/collections/${collectionId}/members/${memberId}/restore`,
    auth,
  );
  assert.equal(restore.statusCode, 200, restore.body);
  assert.equal(restore.json().status, 'active');

  const list = await app.inject({
    method: 'GET',
    url: `/api/v1/collections/${collectionId}/members`,
    headers: { cookie: auth.cookie },
  });
  assert.equal(list.statusCode, 200);
  assert.ok(list.json().items.some((item: { id: string }) => item.id === memberId));

  const auditCount = await client.auditEvent.count({
    where: {
      collectionId,
      objectId: memberId,
      eventType: {
        in: ['collection.member_added', 'collection.member_removed', 'collection.member_restored'],
      },
    },
  });
  assert.equal(auditCount, 3);
});

maybeTest('regular collection member with active contribution cannot be removed', async () => {
  const suffix = randomUUID();
  const password = `password-${suffix}`;
  const admin = await user(`regular-admin-${suffix}@example.test`, password, UserRole.admin);
  const memberUser = await user(`regular-user-${suffix}@example.test`, password);
  const auth = await login(admin.email, password);
  const create = await mutate('POST', '/api/v1/collections', auth, {
    title: 'Members regular',
    goal: 'Goal',
    description: '',
    startDate: day(0),
    endDate: day(5),
    type: 'regular',
    amountType: 'fixed',
    fixedAmountMinor: 100,
    memberUserIds: [memberUser.id],
  });
  assert.equal(create.statusCode, 201, create.body);
  const collectionId = create.json().id as string;
  const member = await client.collectionMember.findFirstOrThrow({
    where: { collectionId, userId: memberUser.id },
  });
  await client.contribution.create({
    data: {
      collectionId,
      memberId: member.id,
      userId: memberUser.id,
      amountMinor: 100,
      paymentMethod: PaymentMethod.cash,
      paymentDate: new Date(`${day(0)}T00:00:00.000Z`),
      status: ContributionStatus.confirmed,
      createdByUserId: admin.id,
      idempotencyKey: randomUUID(),
    },
  });
  const remove = await mutate(
    'DELETE',
    `/api/v1/collections/${collectionId}/members/${member.id}`,
    auth,
  );
  assert.equal(remove.statusCode, 409);
  assert.equal(remove.json().code, 'member_has_active_contribution');
  const refusal = await client.auditEvent.findFirstOrThrow({
    where: { collectionId, objectId: member.id, eventType: 'collection.member_removal_refused' },
  });
  assert.equal((refusal.after as { reason?: string }).reason, 'active_contribution');
  const startStage = await mutate(
    'PATCH',
    `/api/v1/collections/${collectionId}/members/${member.id}`,
    auth,
    {
      startStageId: randomUUID(),
    },
  );
  assert.equal(startStage.statusCode, 409);
});
