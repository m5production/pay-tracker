import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createApiApp } from '../src/app.js';
import { DatabaseService } from '../src/database/database.service.js';
import {
  CollectionAccess,
  CollectionAmountType,
  CollectionStatus,
  CollectionType,
  ContributionStatus,
  MemberStatus,
  PaymentMethod,
  type PrismaClient,
  type User,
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
function day(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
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
async function statistics(auth: { cookie: string }, from: string, to: string) {
  return app.inject({
    method: 'GET',
    url: `/api/v1/users/me/statistics?from=${from}&to=${to}`,
    headers: { cookie: auth.cookie },
  });
}
async function createCollection(params: {
  author: User;
  title: string;
  type?: CollectionType;
  status?: CollectionStatus;
  amountType?: CollectionAmountType;
  fixedAmountMinor?: number | null;
  startDate: string;
  endDate: string;
}) {
  return client.collection.create({
    data: {
      title: params.title,
      goal: 'Goal',
      description: '',
      startDate: day(params.startDate),
      endDate: day(params.endDate),
      type: params.type ?? CollectionType.regular,
      amountType: params.amountType ?? CollectionAmountType.fixed,
      fixedAmountMinor: params.fixedAmountMinor === undefined ? 1000 : params.fixedAmountMinor,
      paymentMethods: [PaymentMethod.bank_transfer],
      access: CollectionAccess.closed,
      status: params.status ?? CollectionStatus.active,
      authorUserId: params.author.id,
    },
  });
}
async function createContribution(params: {
  collectionId: string;
  memberId: string;
  userId: string;
  createdByUserId: string;
  amountMinor: number;
  paymentDate: string;
  status: ContributionStatus;
  stageId?: string | null;
  createdAt?: Date;
}) {
  return client.contribution.create({
    data: {
      collectionId: params.collectionId,
      memberId: params.memberId,
      userId: params.userId,
      createdByUserId: params.createdByUserId,
      amountMinor: params.amountMinor,
      paymentMethod: PaymentMethod.bank_transfer,
      paymentDate: day(params.paymentDate),
      status: params.status,
      stageId: params.stageId ?? null,
      idempotencyKey: `statistics-${randomUUID()}`,
      ...(params.createdAt ? { createdAt: params.createdAt } : {}),
    },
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
  'personal statistics filters contributions by paymentDate and totals only confirmed',
  async () => {
    const suffix = randomUUID();
    const password = `password-${suffix}`;
    const user = await createUser(`stats-user-${suffix}@example.test`, password);
    const moderator = await createUser(
      `stats-mod-${suffix}@example.test`,
      password,
      UserRole.moderator,
    );
    const auth = await login(user.email, password);
    const from = isoDay(-5);
    const to = isoDay(5);
    const collection = await createCollection({
      author: moderator,
      title: `Stats regular ${suffix}`,
      startDate: isoDay(-10),
      endDate: isoDay(10),
    });
    const member = await client.collectionMember.create({
      data: { collectionId: collection.id, userId: user.id },
    });
    const confirmedInPeriod = await createContribution({
      collectionId: collection.id,
      memberId: member.id,
      userId: user.id,
      createdByUserId: user.id,
      amountMinor: 1000,
      paymentDate: isoDay(0),
      status: ContributionStatus.confirmed,
    });
    const rejectedInPeriod = await createContribution({
      collectionId: collection.id,
      memberId: member.id,
      userId: user.id,
      createdByUserId: user.id,
      amountMinor: 1000,
      paymentDate: isoDay(-1),
      status: ContributionStatus.rejected,
    });
    const paidBeforePeriod = await createCollection({
      author: moderator,
      title: `Paid before period ${suffix}`,
      startDate: isoDay(-10),
      endDate: isoDay(10),
    });
    const paidBeforePeriodMember = await client.collectionMember.create({
      data: { collectionId: paidBeforePeriod.id, userId: user.id },
    });
    await createContribution({
      collectionId: paidBeforePeriod.id,
      memberId: paidBeforePeriodMember.id,
      userId: user.id,
      createdByUserId: user.id,
      amountMinor: 1000,
      paymentDate: isoDay(-6),
      status: ContributionStatus.confirmed,
    });

    const outside = await createCollection({
      author: moderator,
      title: `Outside ${suffix}`,
      startDate: isoDay(20),
      endDate: isoDay(30),
    });
    await client.collectionMember.create({
      data: { collectionId: outside.id, userId: user.id },
    });
    const draft = await createCollection({
      author: moderator,
      title: `Draft stats ${suffix}`,
      status: CollectionStatus.draft,
      startDate: isoDay(-1),
      endDate: isoDay(1),
    });
    await client.collectionMember.create({
      data: { collectionId: draft.id, userId: user.id },
    });

    const response = await statistics(auth, from, to);
    assert.equal(response.statusCode, 200, response.body);
    const body = response.json() as {
      totalConfirmedAmountMinor: number;
      collections: Array<{
        collectionId: string;
        contributions: Array<{ id: string; status: string; paymentDate: string }>;
        unpaid: unknown[];
      }>;
    };
    assert.equal(body.totalConfirmedAmountMinor, 1000);
    const item = body.collections.find((entry) => entry.collectionId === collection.id);
    assert.ok(item);
    assert.deepEqual(
      item.contributions.map((contribution) => contribution.id).sort(),
      [confirmedInPeriod.id, rejectedInPeriod.id].sort(),
    );
    assert.deepEqual(item.unpaid, []);
    const paidBeforePeriodItem = body.collections.find(
      (entry) => entry.collectionId === paidBeforePeriod.id,
    );
    assert.ok(paidBeforePeriodItem);
    assert.deepEqual(paidBeforePeriodItem.contributions, []);
    assert.deepEqual(paidBeforePeriodItem.unpaid, []);
    assert.equal(
      body.collections.some((entry) => entry.collectionId === outside.id),
      false,
    );
    assert.equal(
      body.collections.some((entry) => entry.collectionId === draft.id),
      false,
    );
  },
);

maybeTest('staged statistics honors startStage and keeps pending stages unpaid', async () => {
  const suffix = randomUUID();
  const password = `password-${suffix}`;
  const user = await createUser(`stage-stats-${suffix}@example.test`, password);
  const moderator = await createUser(
    `stage-stats-mod-${suffix}@example.test`,
    password,
    UserRole.moderator,
  );
  const auth = await login(user.email, password);
  const collection = await createCollection({
    author: moderator,
    title: `Stats staged ${suffix}`,
    type: CollectionType.staged,
    fixedAmountMinor: null,
    startDate: isoDay(-10),
    endDate: isoDay(20),
  });
  const stageData = [
    { sequence: 1, startDate: isoDay(-10), endDate: isoDay(-5), fixedAmountMinor: 100 },
    { sequence: 2, startDate: isoDay(-4), endDate: isoDay(-1), fixedAmountMinor: 200 },
    { sequence: 3, startDate: isoDay(0), endDate: isoDay(20), fixedAmountMinor: 300 },
  ];
  const stages = [];
  for (const stage of stageData) {
    stages.push(
      await client.stage.create({
        data: {
          collectionId: collection.id,
          sequence: stage.sequence,
          startDate: day(stage.startDate),
          endDate: day(stage.endDate),
          fixedAmountMinor: stage.fixedAmountMinor,
        },
      }),
    );
  }
  const [, secondStage, thirdStage] = stages;
  assert.ok(secondStage);
  assert.ok(thirdStage);
  const member = await client.collectionMember.create({
    data: { collectionId: collection.id, userId: user.id, startStageId: secondStage.id },
  });
  await createContribution({
    collectionId: collection.id,
    memberId: member.id,
    userId: user.id,
    createdByUserId: user.id,
    amountMinor: 200,
    paymentDate: isoDay(0),
    status: ContributionStatus.confirmed,
    stageId: secondStage.id,
  });
  const pendingThird = await createContribution({
    collectionId: collection.id,
    memberId: member.id,
    userId: user.id,
    createdByUserId: user.id,
    amountMinor: 300,
    paymentDate: isoDay(0),
    status: ContributionStatus.pending,
    stageId: thirdStage.id,
  });

  const response = await statistics(auth, isoDay(-5), isoDay(5));
  assert.equal(response.statusCode, 200, response.body);
  const body = response.json() as {
    totalConfirmedAmountMinor: number;
    collections: Array<{
      collectionId: string;
      contributions: Array<{ id: string; status: string }>;
      unpaid: Array<{ stageId: string | null; dueDate: string; amountMinor: number | null }>;
    }>;
  };
  const item = body.collections.find((entry) => entry.collectionId === collection.id);
  assert.ok(item);
  assert.equal(body.totalConfirmedAmountMinor, 200);
  assert.ok(item.contributions.some((contribution) => contribution.id === pendingThird.id));
  assert.deepEqual(item.unpaid, [
    { stageId: thirdStage.id, dueDate: isoDay(20), amountMinor: 300 },
  ]);
});

maybeTest(
  'former members see historical own contributions according to collection type',
  async () => {
    const suffix = randomUUID();
    const password = `password-${suffix}`;
    const user = await createUser(`former-stats-${suffix}@example.test`, password);
    const moderator = await createUser(
      `former-stats-mod-${suffix}@example.test`,
      password,
      UserRole.moderator,
    );
    const auth = await login(user.email, password);
    const removedAt = new Date();

    const regular = await createCollection({
      author: moderator,
      title: `Former regular ${suffix}`,
      startDate: isoDay(-10),
      endDate: isoDay(10),
    });
    const regularMember = await client.collectionMember.create({
      data: {
        collectionId: regular.id,
        userId: user.id,
        status: MemberStatus.removed,
        removedAt,
        removedByUserId: moderator.id,
      },
    });
    const regularContribution = await createContribution({
      collectionId: regular.id,
      memberId: regularMember.id,
      userId: user.id,
      createdByUserId: user.id,
      amountMinor: 1000,
      paymentDate: isoDay(-1),
      status: ContributionStatus.rejected,
    });

    const staged = await createCollection({
      author: moderator,
      title: `Former staged ${suffix}`,
      type: CollectionType.staged,
      fixedAmountMinor: null,
      startDate: isoDay(-10),
      endDate: isoDay(10),
    });
    const firstStage = await client.stage.create({
      data: {
        collectionId: staged.id,
        sequence: 1,
        startDate: day(isoDay(-10)),
        endDate: day(isoDay(-1)),
        fixedAmountMinor: 100,
      },
    });
    const secondStage = await client.stage.create({
      data: {
        collectionId: staged.id,
        sequence: 2,
        startDate: day(isoDay(0)),
        endDate: day(isoDay(10)),
        fixedAmountMinor: 200,
      },
    });
    const stagedMember = await client.collectionMember.create({
      data: {
        collectionId: staged.id,
        userId: user.id,
        status: MemberStatus.removed,
        removedAt,
        removedByUserId: moderator.id,
        startStageId: firstStage.id,
      },
    });
    const beforeRemoval = await createContribution({
      collectionId: staged.id,
      memberId: stagedMember.id,
      userId: user.id,
      createdByUserId: user.id,
      amountMinor: 100,
      paymentDate: isoDay(-1),
      status: ContributionStatus.confirmed,
      stageId: firstStage.id,
      createdAt: new Date(removedAt.getTime() - 60_000),
    });
    const afterRemoval = await createContribution({
      collectionId: staged.id,
      memberId: stagedMember.id,
      userId: user.id,
      createdByUserId: moderator.id,
      amountMinor: 200,
      paymentDate: isoDay(-1),
      status: ContributionStatus.confirmed,
      stageId: secondStage.id,
      createdAt: new Date(removedAt.getTime() + 60_000),
    });

    const response = await statistics(auth, isoDay(-5), isoDay(5));
    assert.equal(response.statusCode, 200, response.body);
    const body = response.json() as {
      totalConfirmedAmountMinor: number;
      collections: Array<{
        collectionId: string;
        contributions: Array<{ id: string }>;
        unpaid: unknown[];
      }>;
    };
    const regularItem = body.collections.find((entry) => entry.collectionId === regular.id);
    assert.ok(regularItem);
    assert.deepEqual(
      regularItem.contributions.map((contribution) => contribution.id),
      [regularContribution.id],
    );
    assert.deepEqual(regularItem.unpaid, []);

    const stagedItem = body.collections.find((entry) => entry.collectionId === staged.id);
    assert.ok(stagedItem);
    assert.deepEqual(
      stagedItem.contributions.map((contribution) => contribution.id),
      [beforeRemoval.id],
    );
    assert.equal(
      stagedItem.contributions.some((contribution) => contribution.id === afterRemoval.id),
      false,
    );
    assert.deepEqual(stagedItem.unpaid, []);
    assert.equal(body.totalConfirmedAmountMinor, 100);
  },
);

maybeTest(
  'statistics includes boundary collection dates and boundary contribution payment dates',
  async () => {
    const suffix = randomUUID();
    const password = `password-${suffix}`;
    const user = await createUser(`boundary-stats-${suffix}@example.test`, password);
    const moderator = await createUser(
      `boundary-stats-mod-${suffix}@example.test`,
      password,
      UserRole.moderator,
    );
    const auth = await login(user.email, password);
    const from = isoDay(0);
    const to = isoDay(10);

    const startsAtTo = await createCollection({
      author: moderator,
      title: `Starts at to ${suffix}`,
      startDate: to,
      endDate: isoDay(20),
    });
    const startsAtToMember = await client.collectionMember.create({
      data: { collectionId: startsAtTo.id, userId: user.id },
    });
    await createContribution({
      collectionId: startsAtTo.id,
      memberId: startsAtToMember.id,
      userId: user.id,
      createdByUserId: user.id,
      amountMinor: 1000,
      paymentDate: to,
      status: ContributionStatus.confirmed,
    });

    const endsAtFrom = await createCollection({
      author: moderator,
      title: `Ends at from ${suffix}`,
      startDate: isoDay(-10),
      endDate: from,
    });
    const endsAtFromMember = await client.collectionMember.create({
      data: { collectionId: endsAtFrom.id, userId: user.id },
    });
    await createContribution({
      collectionId: endsAtFrom.id,
      memberId: endsAtFromMember.id,
      userId: user.id,
      createdByUserId: user.id,
      amountMinor: 1000,
      paymentDate: from,
      status: ContributionStatus.confirmed,
    });
    await createContribution({
      collectionId: endsAtFrom.id,
      memberId: endsAtFromMember.id,
      userId: user.id,
      createdByUserId: user.id,
      amountMinor: 1000,
      paymentDate: isoDay(-1),
      status: ContributionStatus.rejected,
    });

    const response = await statistics(auth, from, to);
    assert.equal(response.statusCode, 200, response.body);
    const body = response.json() as {
      totalConfirmedAmountMinor: number;
      collections: Array<{
        collectionId: string;
        contributions: Array<{ paymentDate: string }>;
      }>;
    };
    const first = body.collections.find((entry) => entry.collectionId === startsAtTo.id);
    const second = body.collections.find((entry) => entry.collectionId === endsAtFrom.id);
    assert.ok(first);
    assert.ok(second);
    assert.deepEqual(
      first.contributions.map((contribution) => contribution.paymentDate),
      [to],
    );
    assert.deepEqual(
      second.contributions.map((contribution) => contribution.paymentDate),
      [from],
    );
    assert.equal(body.totalConfirmedAmountMinor, 2000);
  },
);

maybeTest('statistics validates the requested period and requires authentication', async () => {
  const suffix = randomUUID();
  const password = `password-${suffix}`;
  const user = await createUser(`validation-stats-${suffix}@example.test`, password);
  const auth = await login(user.email, password);

  const reversed = await statistics(auth, isoDay(5), isoDay(1));
  assert.equal(reversed.statusCode, 400);
  const missing = await app.inject({
    method: 'GET',
    url: '/api/v1/users/me/statistics',
    headers: { cookie: auth.cookie },
  });
  assert.equal(missing.statusCode, 400);
  const anonymous = await app.inject({
    method: 'GET',
    url: `/api/v1/users/me/statistics?from=${isoDay(0)}&to=${isoDay(1)}`,
  });
  assert.equal(anonymous.statusCode, 401);
});
