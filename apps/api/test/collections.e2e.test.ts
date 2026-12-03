import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createApiApp } from '../src/app.js';
import { CollectionsService } from '../src/collections/collections.service.js';
import { DatabaseService } from '../src/database/database.service.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import {
  CollectionAmountType,
  CollectionStatus,
  CollectionType,
  PaymentMethod,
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

function cookieValue(header: string | string[] | undefined): string {
  assert.ok(header);
  const first = Array.isArray(header) ? header[0] : header;
  assert.ok(first);
  const cookie = first.split(';')[0];
  assert.ok(cookie);
  return cookie;
}

function isoDay(offset: number): string {
  return new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);
}

async function createUser(email: string, password: string, role: UserRole = UserRole.user) {
  return client.user.create({
    data: {
      email,
      displayName: email.split('@')[0] ?? 'User',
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
    cookie: cookieValue(response.headers['set-cookie']),
    csrf: response.json().csrfToken as string,
    user: response.json().user as { id: string; role: string },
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

maybeTest(
  'regular collection lifecycle, conditional publish, locked fields and audit diff work',
  async () => {
    const suffix = randomUUID();
    const password = `password-${suffix}`;
    const admin = await createUser(`col-admin-${suffix}@example.test`, password, UserRole.admin);
    const auth = await login(admin.email, password);

    const create = await mutate('POST', '/api/v1/collections', auth, {
      title: 'Regular collection',
      goal: 'Goal',
      description: 'Description',
      startDate: isoDay(0),
      endDate: isoDay(10),
      type: 'regular',
      amountType: 'fixed',
      fixedAmountMinor: 1000,
      paymentMethods: ['bank_transfer'],
      memberUserIds: [admin.id],
    });
    assert.equal(create.statusCode, 201, create.body);
    const collectionId = create.json().id as string;

    const concurrent = await Promise.all([
      mutate('POST', `/api/v1/collections/${collectionId}/publish`, auth),
      mutate('POST', `/api/v1/collections/${collectionId}/publish`, auth),
    ]);
    assert.deepEqual(
      concurrent.map((response) => response.statusCode).sort(),
      [200, 409],
      concurrent.map((response) => response.body).join('\n'),
    );

    const lockedStart = await mutate('PATCH', `/api/v1/collections/${collectionId}`, auth, {
      startDate: isoDay(1),
    });
    assert.equal(lockedStart.statusCode, 409);

    const addMethod = await mutate('PATCH', `/api/v1/collections/${collectionId}`, auth, {
      paymentMethods: ['bank_transfer', 'cash'],
    });
    assert.equal(addMethod.statusCode, 200, addMethod.body);
    const removeMethod = await mutate('PATCH', `/api/v1/collections/${collectionId}`, auth, {
      paymentMethods: ['bank_transfer'],
    });
    assert.equal(removeMethod.statusCode, 409);

    const receiptOff = await mutate('PATCH', `/api/v1/collections/${collectionId}`, auth, {
      requireReceipt: false,
    });
    assert.equal(receiptOff.statusCode, 200);
    const receiptOn = await mutate('PATCH', `/api/v1/collections/${collectionId}`, auth, {
      requireReceipt: true,
    });
    assert.equal(receiptOn.statusCode, 409);

    const extend = await mutate('PATCH', `/api/v1/collections/${collectionId}`, auth, {
      title: 'Changed title',
      endDate: isoDay(15),
    });
    assert.equal(extend.statusCode, 200, extend.body);
    assert.equal(extend.json().title, 'Changed title');
    assert.equal(extend.json().endDate, isoDay(15));

    const audit = await client.auditEvent.findFirstOrThrow({
      where: { collectionId, eventType: 'collection.updated' },
      orderBy: { occurredAt: 'desc' },
    });
    assert.deepEqual(audit.before, { endDate: isoDay(10), title: 'Regular collection' });
    assert.deepEqual(audit.after, { endDate: isoDay(15), title: 'Changed title' });

    const cancel = await mutate('POST', `/api/v1/collections/${collectionId}/cancel`, auth);
    assert.equal(cancel.statusCode, 200);
    assert.equal(cancel.json().status, 'cancelled');
  },
);

maybeTest(
  'staged collection validates continuity and allows only future stage mutations',
  async () => {
    const suffix = randomUUID();
    const password = `password-${suffix}`;
    const admin = await createUser(`stage-admin-${suffix}@example.test`, password, UserRole.admin);
    const auth = await login(admin.email, password);

    const invalid = await mutate('POST', '/api/v1/collections', auth, {
      title: 'Invalid stages',
      goal: 'Goal',
      description: '',
      startDate: isoDay(0),
      endDate: isoDay(20),
      type: 'staged',
      amountType: 'fixed',
      memberUserIds: [admin.id],
      stages: [
        { endDate: isoDay(1), fixedAmountMinor: 100 },
        { endDate: isoDay(19), fixedAmountMinor: 200 },
      ],
    });
    assert.equal(invalid.statusCode, 400);

    const create = await mutate('POST', '/api/v1/collections', auth, {
      title: 'Staged collection',
      goal: 'Goal',
      description: '',
      startDate: isoDay(0),
      endDate: isoDay(20),
      type: 'staged',
      amountType: 'fixed',
      memberUserIds: [admin.id],
      stages: [
        { endDate: isoDay(1), fixedAmountMinor: 100 },
        { endDate: isoDay(20), fixedAmountMinor: 200 },
      ],
    });
    assert.equal(create.statusCode, 201, create.body);
    const collectionId = create.json().id as string;
    const initialStages = create.json().stages as {
      id: string;
      sequence: number;
      startDate: string;
      endDate: string;
    }[];
    assert.equal(initialStages.length, 2);
    assert.equal(initialStages[0]?.startDate, isoDay(0));
    assert.equal(initialStages[1]?.startDate, isoDay(2));

    const publish = await mutate('POST', `/api/v1/collections/${collectionId}/publish`, auth);
    assert.equal(publish.statusCode, 200, publish.body);

    const firstStageId = initialStages[0]?.id;
    const lastStageId = initialStages[1]?.id;
    assert.ok(firstStageId);
    assert.ok(lastStageId);
    const updateStarted = await mutate(
      'PATCH',
      `/api/v1/collections/${collectionId}/stages/${firstStageId}`,
      auth,
      { endDate: isoDay(2), fixedAmountMinor: 100 },
    );
    assert.equal(updateStarted.statusCode, 409);

    const addFuture = await mutate('POST', `/api/v1/collections/${collectionId}/stages`, auth, {
      endDate: isoDay(10),
      fixedAmountMinor: 300,
    });
    assert.equal(addFuture.statusCode, 201, addFuture.body);
    assert.equal(addFuture.json().sequence, 2);
    assert.equal(addFuture.json().startDate, isoDay(2));

    const addedStageId = addFuture.json().id as string;
    const updateFuture = await mutate(
      'PATCH',
      `/api/v1/collections/${collectionId}/stages/${addedStageId}`,
      auth,
      { endDate: isoDay(12), fixedAmountMinor: 350 },
    );
    assert.equal(updateFuture.statusCode, 200, updateFuture.body);
    assert.equal(updateFuture.json().endDate, isoDay(12));
    assert.equal(updateFuture.json().fixedAmountMinor, 350);

    const afterAdd = await app.inject({
      method: 'GET',
      url: `/api/v1/collections/${collectionId}`,
      headers: { cookie: auth.cookie },
    });
    assert.equal(afterAdd.statusCode, 200);
    assert.equal(afterAdd.json().stages.length, 3);
    assert.equal(afterAdd.json().stages[2].startDate, isoDay(13));

    const deleteLast = await mutate(
      'DELETE',
      `/api/v1/collections/${collectionId}/stages/${lastStageId}`,
      auth,
    );
    assert.equal(deleteLast.statusCode, 204, deleteLast.body);

    const afterDelete = await app.inject({
      method: 'GET',
      url: `/api/v1/collections/${collectionId}`,
      headers: { cookie: auth.cookie },
    });
    assert.equal(afterDelete.statusCode, 200);
    const stages = afterDelete.json().stages as {
      sequence: number;
      startDate: string;
      endDate: string;
    }[];
    assert.equal(stages.length, 2);
    assert.equal(stages[1]?.endDate, isoDay(20));
    assert.equal(stages[1]?.startDate, isoDay(2));

    const deleteStarted = await mutate(
      'DELETE',
      `/api/v1/collections/${collectionId}/stages/${firstStageId}`,
      auth,
    );
    assert.equal(deleteStarted.statusCode, 409);

    const auditEvents = await client.auditEvent.findMany({
      where: {
        collectionId,
        eventType: {
          in: ['collection.stage_added', 'collection.stage_updated', 'collection.stage_deleted'],
        },
      },
    });
    assert.equal(auditEvents.length, 6);
  },
);

maybeTest(
  'stage preview is contiguous and wholesale pre-start stage replacement works',
  async () => {
    const suffix = randomUUID();
    const password = `password-${suffix}`;
    const admin = await createUser(
      `preview-admin-${suffix}@example.test`,
      password,
      UserRole.admin,
    );
    const auth = await login(admin.email, password);
    const create = await mutate('POST', '/api/v1/collections', auth, {
      title: 'Future staged collection',
      goal: 'Goal',
      description: '',
      startDate: isoDay(5),
      endDate: isoDay(75),
      type: 'staged',
      amountType: 'fixed',
      memberUserIds: [admin.id],
      stages: [
        { endDate: isoDay(30), fixedAmountMinor: 100 },
        { endDate: isoDay(75), fixedAmountMinor: 100 },
      ],
    });
    assert.equal(create.statusCode, 201, create.body);
    const collectionId = create.json().id as string;

    const preview = await mutate(
      'POST',
      `/api/v1/collections/${collectionId}/stages/preview`,
      auth,
      {
        frequency: 'monthly',
        fixedAmountMinor: 500,
      },
    );
    assert.equal(preview.statusCode, 200, preview.body);
    const previewStages = preview.json().stages as { endDate: string; fixedAmountMinor?: number }[];
    assert.ok(previewStages.length >= 2);
    assert.equal(previewStages.at(-1)?.endDate, isoDay(75));
    assert.ok(previewStages.every((stage) => stage.fixedAmountMinor === 500));

    const replace = await mutate('PATCH', `/api/v1/collections/${collectionId}`, auth, {
      stages: [
        { endDate: isoDay(20), fixedAmountMinor: 700 },
        { endDate: isoDay(45), fixedAmountMinor: 800 },
        { endDate: isoDay(75), fixedAmountMinor: 900 },
      ],
    });
    assert.equal(replace.statusCode, 200, replace.body);
    assert.equal(replace.json().stages.length, 3);
    assert.equal(replace.json().stages[0].fixedAmountMinor, 700);
    assert.equal(replace.json().stages[1].startDate, isoDay(21));

    const audit = await client.auditEvent.findFirstOrThrow({
      where: { collectionId, eventType: 'collection.updated' },
      orderBy: { occurredAt: 'desc' },
    });
    assert.ok(JSON.stringify(audit.before).includes('"stages"'));
    assert.ok(JSON.stringify(audit.after).includes('"fixedAmountMinor":900'));
  },
);

maybeTest('pre-start collection type conversion keeps stage and member consistency', async () => {
  const suffix = randomUUID();
  const password = `password-${suffix}`;
  const admin = await createUser(`convert-admin-${suffix}@example.test`, password, UserRole.admin);
  const auth = await login(admin.email, password);
  const create = await mutate('POST', '/api/v1/collections', auth, {
    title: 'Convertible collection',
    goal: 'Goal',
    description: '',
    startDate: isoDay(5),
    endDate: isoDay(30),
    type: 'regular',
    amountType: 'fixed',
    fixedAmountMinor: 1000,
    memberUserIds: [admin.id],
  });
  assert.equal(create.statusCode, 201, create.body);
  const collectionId = create.json().id as string;

  const missingStages = await mutate('PATCH', `/api/v1/collections/${collectionId}`, auth, {
    type: 'staged',
  });
  assert.equal(missingStages.statusCode, 400);

  const convert = await mutate('PATCH', `/api/v1/collections/${collectionId}`, auth, {
    type: 'staged',
    stages: [
      { endDate: isoDay(15), fixedAmountMinor: 500 },
      { endDate: isoDay(30), fixedAmountMinor: 600 },
    ],
  });
  assert.equal(convert.statusCode, 200, convert.body);
  assert.equal(convert.json().type, 'staged');
  assert.equal(convert.json().stages.length, 2);
  const member = await client.collectionMember.findFirstOrThrow({
    where: { collectionId, userId: admin.id },
  });
  assert.equal(member.startStageId, convert.json().stages[0].id);

  const back = await mutate('PATCH', `/api/v1/collections/${collectionId}`, auth, {
    type: 'regular',
    fixedAmountMinor: 1000,
  });
  assert.equal(back.statusCode, 200, back.body);
  assert.equal(back.json().type, 'regular');
  assert.equal(back.json().stages.length, 0);
  const memberAfter = await client.collectionMember.findFirstOrThrow({
    where: { collectionId, userId: admin.id },
  });
  assert.equal(memberAfter.startStageId, null);
});

maybeTest('expired active collections complete as an audited system transition', async () => {
  const suffix = randomUUID();
  const password = `password-${suffix}`;
  const admin = await createUser(`system-admin-${suffix}@example.test`, password, UserRole.admin);
  const collection = await client.collection.create({
    data: {
      title: 'Expired collection',
      goal: 'Goal',
      description: '',
      startDate: new Date(`${isoDay(-10)}T00:00:00.000Z`),
      endDate: new Date(`${isoDay(-1)}T00:00:00.000Z`),
      type: CollectionType.regular,
      amountType: CollectionAmountType.fixed,
      fixedAmountMinor: 1000,
      paymentMethods: [PaymentMethod.bank_transfer],
      status: CollectionStatus.active,
      authorUserId: admin.id,
    },
  });

  const cancelled = await client.collection.create({
    data: {
      title: `Cancelled expired ${suffix}`,
      goal: 'Goal',
      description: '',
      startDate: new Date(`${isoDay(-10)}T00:00:00.000Z`),
      endDate: new Date(`${isoDay(-1)}T00:00:00.000Z`),
      type: CollectionType.regular,
      amountType: CollectionAmountType.fixed,
      fixedAmountMinor: 1000,
      paymentMethods: [PaymentMethod.bank_transfer],
      status: CollectionStatus.cancelled,
      authorUserId: admin.id,
    },
  });

  const service = app.get(CollectionsService);
  // The shared test database may contain other expired collections left by
  // interrupted runs, so only a lower bound is hermetic here.
  assert.ok((await service.completeExpiredCollections()) >= 1);
  assert.equal(await service.completeExpiredCollections(), 0);
  const updated = await client.collection.findUniqueOrThrow({ where: { id: collection.id } });
  assert.equal(updated.status, CollectionStatus.completed);
  const audit = await client.auditEvent.findFirstOrThrow({
    where: { collectionId: collection.id, eventType: 'collection.completed' },
  });
  assert.equal(audit.actorType, 'system');
  assert.equal(
    await client.auditEvent.count({
      where: { collectionId: collection.id, eventType: 'collection.completed' },
    }),
    1,
  );
  const cancelledAfter = await client.collection.findUniqueOrThrow({
    where: { id: cancelled.id },
  });
  assert.equal(cancelledAfter.status, CollectionStatus.cancelled);
  assert.equal(
    await client.auditEvent.count({
      where: { collectionId: cancelled.id, eventType: 'collection.completed' },
    }),
    0,
  );
});

maybeTest(
  'draft collection ignores start-date locks, can be restructured and then published',
  async () => {
    const suffix = randomUUID();
    const password = `password-${suffix}`;
    const admin = await createUser(`draft-admin-${suffix}@example.test`, password, UserRole.admin);
    const auth = await login(admin.email, password);

    const create = await mutate('POST', '/api/v1/collections', auth, {
      title: 'Past draft',
      goal: 'Goal',
      description: '',
      startDate: isoDay(-5),
      endDate: isoDay(30),
      type: 'staged',
      amountType: 'fixed',
      paymentMethods: ['bank_transfer', 'cash'],
      requireReceipt: false,
      memberUserIds: [admin.id],
      stages: [
        { endDate: isoDay(10), fixedAmountMinor: 100 },
        { endDate: isoDay(30), fixedAmountMinor: 200 },
      ],
    });
    assert.equal(create.statusCode, 201, create.body);
    const collectionId = create.json().id as string;
    const firstStageId = (create.json().stages as { id: string }[])[0]?.id;
    assert.ok(firstStageId);

    // Locked fields of published collections remain editable while the collection is a draft.
    const edit = await mutate('PATCH', `/api/v1/collections/${collectionId}`, auth, {
      startDate: isoDay(-4),
      paymentMethods: ['bank_transfer'],
      requireReceipt: true,
    });
    assert.equal(edit.statusCode, 200, edit.body);
    assert.equal(edit.json().startDate, isoDay(-4));
    assert.deepEqual(edit.json().paymentMethods, ['bank_transfer']);
    assert.equal(edit.json().requireReceipt, true);

    // A draft may also widen the constraints back before publishing.
    const widen = await mutate('PATCH', `/api/v1/collections/${collectionId}`, auth, {
      paymentMethods: ['bank_transfer', 'cash'],
      requireReceipt: false,
    });
    assert.equal(widen.statusCode, 200, widen.body);

    // Stage operations ignore the start-date lock for drafts, even for already started stages.
    const updateStartedStage = await mutate(
      'PATCH',
      `/api/v1/collections/${collectionId}/stages/${firstStageId}`,
      auth,
      { endDate: isoDay(10), fixedAmountMinor: 150 },
    );
    assert.equal(updateStartedStage.statusCode, 200, updateStartedStage.body);

    const addStage = await mutate('POST', `/api/v1/collections/${collectionId}/stages`, auth, {
      endDate: isoDay(20),
      fixedAmountMinor: 300,
    });
    assert.equal(addStage.statusCode, 201, addStage.body);
    const addedStageId = addStage.json().id as string;
    const deleteStage = await mutate(
      'DELETE',
      `/api/v1/collections/${collectionId}/stages/${addedStageId}`,
      auth,
    );
    assert.equal(deleteStage.statusCode, 204, deleteStage.body);

    // Publishing is impossible while the start date is in the past, so the draft can be fixed.
    const publishEarly = await mutate('POST', `/api/v1/collections/${collectionId}/publish`, auth);
    assert.equal(publishEarly.statusCode, 409);
    const fixStart = await mutate('PATCH', `/api/v1/collections/${collectionId}`, auth, {
      startDate: isoDay(0),
    });
    assert.equal(fixStart.statusCode, 200, fixStart.body);
    const publish = await mutate('POST', `/api/v1/collections/${collectionId}/publish`, auth);
    assert.equal(publish.statusCode, 200, publish.body);

    // After publication the start-date locks apply again.
    const lockedEdit = await mutate('PATCH', `/api/v1/collections/${collectionId}`, auth, {
      startDate: isoDay(1),
    });
    assert.equal(lockedEdit.statusCode, 409);
    const removeMethod = await mutate('PATCH', `/api/v1/collections/${collectionId}`, auth, {
      paymentMethods: ['bank_transfer'],
    });
    assert.equal(removeMethod.statusCode, 409);
    const turnReceiptOff = await mutate('PATCH', `/api/v1/collections/${collectionId}`, auth, {
      requireReceipt: false,
    });
    assert.equal(turnReceiptOff.statusCode, 200);
    const turnReceiptOn = await mutate('PATCH', `/api/v1/collections/${collectionId}`, auth, {
      requireReceipt: true,
    });
    assert.equal(turnReceiptOn.statusCode, 409);
    const lockedStage = await mutate(
      'PATCH',
      `/api/v1/collections/${collectionId}/stages/${firstStageId}`,
      auth,
      { endDate: isoDay(10), fixedAmountMinor: 100 },
    );
    assert.equal(lockedStage.statusCode, 409);
  },
);

maybeTest(
  'deleting a future stage reassigns member start stages to the covering stage with audit',
  async () => {
    const suffix = randomUUID();
    const password = `password-${suffix}`;
    const admin = await createUser(
      `reassign-admin-${suffix}@example.test`,
      password,
      UserRole.admin,
    );
    const auth = await login(admin.email, password);

    const create = await mutate('POST', '/api/v1/collections', auth, {
      title: 'Reassign staged',
      goal: 'Goal',
      description: '',
      startDate: isoDay(1),
      endDate: isoDay(20),
      type: 'staged',
      amountType: 'fixed',
      memberUserIds: [admin.id],
      stages: [
        { endDate: isoDay(5), fixedAmountMinor: 100 },
        { endDate: isoDay(10), fixedAmountMinor: 200 },
        { endDate: isoDay(20), fixedAmountMinor: 300 },
      ],
    });
    assert.equal(create.statusCode, 201, create.body);
    const collectionId = create.json().id as string;
    const stages = create.json().stages as { id: string; sequence: number }[];
    const member = (create.json().members as { id: string; startStageId: string | null }[])[0];
    assert.ok(member);

    // Creating a collection writes one member_added audit event per initial member.
    const addedEvents = await client.auditEvent.count({
      where: { collectionId, eventType: 'collection.member_added' },
    });
    assert.equal(addedEvents, 1);

    const secondStageId = stages[1]?.id;
    assert.ok(secondStageId);
    const moveStart = await mutate(
      'PATCH',
      `/api/v1/collections/${collectionId}/members/${member.id}`,
      auth,
      { startStageId: secondStageId },
    );
    assert.equal(moveStart.statusCode, 200, moveStart.body);

    const thirdStageId = stages[2]?.id;
    const deleteStage = await mutate(
      'DELETE',
      `/api/v1/collections/${collectionId}/stages/${secondStageId}`,
      auth,
    );
    assert.equal(deleteStage.statusCode, 204, deleteStage.body);

    const reloaded = await client.collectionMember.findUniqueOrThrow({
      where: { id: member.id },
    });
    assert.equal(reloaded.startStageId, thirdStageId);

    const reassignment = await client.auditEvent.findFirstOrThrow({
      where: {
        collectionId,
        objectId: member.id,
        eventType: 'collection.member_start_stage_changed',
      },
      orderBy: { occurredAt: 'desc' },
    });
    assert.deepEqual(reassignment.before, { startStageId: secondStageId });
    assert.deepEqual(reassignment.after, { startStageId: thirdStageId });
  },
);
