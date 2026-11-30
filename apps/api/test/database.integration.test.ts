import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import type { AppConfig } from '../src/config/app-config.js';
import { DatabaseService } from '../src/database/database.service.js';
import { UnitOfWorkService } from '../src/database/unit-of-work.service.js';
import {
  AuditActorType,
  AuditObjectType,
  CollectionAccess,
  CollectionAmountType,
  CollectionType,
  ContributionStatus,
  PaymentMethod,
  type PrismaClient,
  UserRole,
  UserStatus,
} from '../src/generated/prisma/client.js';

const databaseUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
const maybeTest = databaseUrl ? test : test.skip;

let database: DatabaseService;
let unitOfWork: UnitOfWorkService;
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
  unitOfWork = new UnitOfWorkService(database);
  client = database.getClient();
});

after(async () => {
  await database?.onModuleDestroy();
});

maybeTest('unit of work commits audit and outbox atomically', async () => {
  const objectId = randomUUID();
  const eventType = `test.uow_commit.${randomUUID()}`;

  await unitOfWork.execute(async ({ recordAudit, enqueueOutbox }) => {
    await recordAudit({
      actorType: AuditActorType.system,
      eventType,
      objectType: AuditObjectType.user,
      objectId,
      after: { committed: true },
    });
    await enqueueOutbox({
      eventType,
      payload: { objectId },
    });
  });

  assert.equal(await client.auditEvent.count({ where: { eventType } }), 1);
  assert.equal(await client.outboxEvent.count({ where: { eventType } }), 1);
});

maybeTest('unit of work removes secrets and token hashes from audit payloads', async () => {
  const eventType = `test.audit_sanitized.${randomUUID()}`;

  await unitOfWork.execute(async ({ recordAudit }) => {
    await recordAudit({
      actorType: AuditActorType.system,
      eventType,
      objectType: AuditObjectType.user,
      objectId: randomUUID(),
      after: {
        displayName: 'Safe value',
        password: 'secret-password',
        nested: {
          tokenHash: 'secret-token-hash',
          objectKey: 'private-storage-key',
          receipt: {
            fileName: 'receipt.pdf',
            sizeBytes: 100,
          },
        },
      },
    });
  });

  const event = await client.auditEvent.findFirstOrThrow({ where: { eventType } });
  const serialized = JSON.stringify(event.after);
  assert.equal(serialized.includes('secret-password'), false);
  assert.equal(serialized.includes('secret-token-hash'), false);
  assert.equal(serialized.includes('private-storage-key'), false);
  assert.equal(serialized.includes('Safe value'), true);
  assert.equal(serialized.includes('receipt.pdf'), true);
});

maybeTest('unit of work rolls back audit and outbox with the business failure', async () => {
  const objectId = randomUUID();
  const eventType = `test.uow_rollback.${randomUUID()}`;

  await assert.rejects(
    unitOfWork.execute(async ({ recordAudit, enqueueOutbox }) => {
      await recordAudit({
        actorType: AuditActorType.system,
        eventType,
        objectType: AuditObjectType.user,
        objectId,
      });
      await enqueueOutbox({
        eventType,
        payload: { objectId },
      });
      throw new Error('forced rollback');
    }),
    /forced rollback/u,
  );

  assert.equal(await client.auditEvent.count({ where: { eventType } }), 0);
  assert.equal(await client.outboxEvent.count({ where: { eventType } }), 0);
});

maybeTest('audit events are immutable at database level', async () => {
  const eventType = `test.audit_immutable.${randomUUID()}`;
  const event = await client.auditEvent.create({
    data: {
      actorType: AuditActorType.system,
      eventType,
      objectType: AuditObjectType.user,
      objectId: randomUUID(),
    },
  });

  await assert.rejects(
    client.auditEvent.update({
      where: { id: event.id },
      data: { eventType: `${eventType}.updated` },
    }),
    /audit_events are immutable/u,
  );
  await assert.rejects(
    client.auditEvent.delete({ where: { id: event.id } }),
    /audit_events are immutable/u,
  );
});

maybeTest('database enforces case-insensitive user email uniqueness', async () => {
  const suffix = randomUUID();
  const email = `case-${suffix}@example.test`;
  const user = await client.user.create({
    data: {
      email,
      displayName: 'Case Test',
      role: UserRole.user,
      status: UserStatus.active,
    },
  });

  assert.ok(user.id);
  await assert.rejects(
    client.user.create({
      data: {
        email: email.toUpperCase(),
        displayName: 'Case Test Duplicate',
        role: UserRole.user,
        status: UserStatus.active,
      },
    }),
  );
});

maybeTest('database enforces one active regular contribution per member', async () => {
  const suffix = randomUUID();
  const user = await client.user.create({
    data: {
      email: `contribution-${suffix}@example.test`,
      displayName: 'Contribution Test',
      role: UserRole.user,
      status: UserStatus.active,
    },
  });
  const collection = await client.collection.create({
    data: {
      title: `Contribution invariant ${suffix}`,
      goal: 'Integration test',
      description: 'Integration test collection',
      startDate: new Date('2026-01-01T00:00:00.000Z'),
      endDate: new Date('2026-12-31T00:00:00.000Z'),
      type: CollectionType.regular,
      amountType: CollectionAmountType.fixed,
      fixedAmountMinor: 1000,
      paymentMethods: [PaymentMethod.bank_transfer],
      access: CollectionAccess.closed,
      authorUserId: user.id,
    },
  });
  const member = await client.collectionMember.create({
    data: {
      collectionId: collection.id,
      userId: user.id,
    },
  });

  const first = await client.contribution.create({
    data: {
      collectionId: collection.id,
      memberId: member.id,
      userId: user.id,
      amountMinor: 1000,
      paymentMethod: PaymentMethod.bank_transfer,
      paymentDate: new Date('2026-02-01T00:00:00.000Z'),
      createdByUserId: user.id,
      idempotencyKey: `first-${suffix}`,
    },
  });

  const duplicateData = {
    collectionId: collection.id,
    memberId: member.id,
    userId: user.id,
    amountMinor: 1000,
    paymentMethod: PaymentMethod.bank_transfer,
    paymentDate: new Date('2026-02-01T00:00:00.000Z'),
    createdByUserId: user.id,
    idempotencyKey: `second-${suffix}`,
  };

  await assert.rejects(client.contribution.create({ data: duplicateData }));

  await client.contribution.update({
    where: { id: first.id },
    data: { status: ContributionStatus.rejected },
  });
  const second = await client.contribution.create({ data: duplicateData });
  assert.ok(second.id);

  await client.contribution.update({
    where: { id: second.id },
    data: { status: ContributionStatus.revoked },
  });
  await assert.rejects(
    client.contribution.create({
      data: {
        ...duplicateData,
        amountMinor: 0,
        idempotencyKey: `zero-${suffix}`,
      },
    }),
  );

  const parallelUser = await client.user.create({
    data: {
      email: `parallel-contribution-${suffix}@example.test`,
      displayName: 'Parallel Contribution Test',
      role: UserRole.user,
      status: UserStatus.active,
    },
  });
  const parallelMember = await client.collectionMember.create({
    data: {
      collectionId: collection.id,
      userId: parallelUser.id,
    },
  });
  const makeParallelData = (idempotencyKey: string) => ({
    collectionId: collection.id,
    memberId: parallelMember.id,
    userId: parallelUser.id,
    amountMinor: 1000,
    paymentMethod: PaymentMethod.bank_transfer,
    paymentDate: new Date('2026-02-01T00:00:00.000Z'),
    createdByUserId: user.id,
    idempotencyKey,
  });
  const parallelResults = await Promise.allSettled([
    client.contribution.create({ data: makeParallelData(`parallel-a-${suffix}`) }),
    client.contribution.create({ data: makeParallelData(`parallel-b-${suffix}`) }),
  ]);

  assert.equal(parallelResults.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(parallelResults.filter((result) => result.status === 'rejected').length, 1);
  assert.equal(
    await client.contribution.count({
      where: {
        memberId: parallelMember.id,
        status: { in: [ContributionStatus.pending, ContributionStatus.confirmed] },
      },
    }),
    1,
  );
});
