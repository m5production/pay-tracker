import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createApiApp } from '../src/app.js';
import { DatabaseService } from '../src/database/database.service.js';
import { type PrismaClient, UserRole, UserStatus } from '../src/generated/prisma/client.js';
import { hashPassword } from '../src/security/password-hash.js';
import { createTestConfig } from './test-config.js';

const databaseUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
const maybeTest = databaseUrl ? test : test.skip;
const DAY = 86_400_000;
let app: NestFastifyApplication;
let database: DatabaseService;
let client: PrismaClient;
let originalDatabaseUrl: string | undefined;

function day(offset = 0) {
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
  method: 'POST' | 'PATCH' | 'DELETE' | 'PUT',
  url: string,
  auth: { cookie: string; csrf: string },
  payload?: unknown,
  headers: Record<string, string> = {},
) {
  return app.inject({
    method,
    url,
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrf, ...headers },
    ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> | Buffer }),
  });
}
async function createCollection(
  auth: { cookie: string; csrf: string },
  memberIds: string[],
  requireReceipt = false,
) {
  const response = await mutate('POST', '/api/v1/collections', auth, {
    title: 'Contribution collection',
    goal: 'Goal',
    description: '',
    startDate: day(0),
    endDate: day(10),
    type: 'regular',
    amountType: 'fixed',
    fixedAmountMinor: 1000,
    requireReceipt,
    memberUserIds: memberIds,
  });
  assert.equal(response.statusCode, 201, response.body);
  const collectionId = response.json().id as string;
  const publish = await mutate('POST', `/api/v1/collections/${collectionId}/publish`, auth);
  assert.equal(publish.statusCode, 200, publish.body);
  return collectionId;
}
function multipartUpload(filename: string, mime: string, content: Buffer) {
  const boundary = 'paytrackerboundary';
  return {
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`,
      ),
      content,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
  };
}
function pngUpload(filename = 'receipt.png') {
  return multipartUpload(
    filename,
    'image/png',
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]),
  );
}

before(async () => {
  if (!databaseUrl) return;
  originalDatabaseUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = databaseUrl;
  process.env.NODE_ENV = 'test';
  process.env.LOG_LEVEL = 'silent';
  process.env.S3_ENDPOINT = 'http://127.0.0.1:9000';
  process.env.S3_REGION = 'us-east-1';
  process.env.S3_BUCKET = 'pay-tracker-receipts-test';
  process.env.S3_ACCESS_KEY = 'pay_tracker_dev';
  process.env.S3_SECRET_KEY = 'pay_tracker_dev_password';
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

maybeTest('participant claim is idempotent and follows confirm/revoke lifecycle', async () => {
  const suffix = randomUUID();
  const password = `password-${suffix}`;
  const moderator = await user(`mod-${suffix}@example.test`, password, UserRole.moderator);
  const participant = await user(`pay-${suffix}@example.test`, password);
  const modAuth = await login(moderator.email, password);
  const userAuth = await login(participant.email, password);
  const collectionId = await createCollection(modAuth, [participant.id]);
  const payload = { paymentMethod: 'bank_transfer', paymentDate: day(0) };
  const key = randomUUID();

  const create = await mutate(
    'POST',
    `/api/v1/collections/${collectionId}/contributions`,
    userAuth,
    payload,
    { 'idempotency-key': key },
  );
  assert.equal(create.statusCode, 201, create.body);
  assert.equal(create.json().status, 'pending');
  assert.equal(create.json().amountMinor, 1000);
  const contributionId = create.json().id as string;

  const retry = await mutate(
    'POST',
    `/api/v1/collections/${collectionId}/contributions`,
    userAuth,
    payload,
    { 'idempotency-key': key },
  );
  assert.equal(retry.statusCode, 200);
  assert.equal(retry.json().id, contributionId);
  assert.equal(
    await client.contribution.count({ where: { collectionId, userId: participant.id } }),
    1,
  );

  const duplicate = await mutate(
    'POST',
    `/api/v1/collections/${collectionId}/contributions`,
    userAuth,
    payload,
    { 'idempotency-key': randomUUID() },
  );
  assert.equal(duplicate.statusCode, 409);

  const cashByParticipant = await mutate(
    'POST',
    `/api/v1/collections/${collectionId}/contributions`,
    userAuth,
    { ...payload, paymentMethod: 'cash' },
    { 'idempotency-key': randomUUID() },
  );
  assert.equal(cashByParticipant.statusCode, 403);

  const confirm = await mutate('POST', `/api/v1/contributions/${contributionId}/confirm`, modAuth);
  assert.equal(confirm.statusCode, 200, confirm.body);
  assert.equal(confirm.json().status, 'confirmed');

  const participantRevoke = await mutate(
    'POST',
    `/api/v1/contributions/${contributionId}/revoke`,
    userAuth,
  );
  assert.equal(participantRevoke.statusCode, 409);
  const moderatorRevoke = await mutate(
    'POST',
    `/api/v1/contributions/${contributionId}/revoke`,
    modAuth,
  );
  assert.equal(moderatorRevoke.statusCode, 200);
  assert.equal(moderatorRevoke.json().status, 'revoked');

  const recreate = await mutate(
    'POST',
    `/api/v1/collections/${collectionId}/contributions`,
    userAuth,
    payload,
    { 'idempotency-key': randomUUID() },
  );
  assert.equal(recreate.statusCode, 201, recreate.body);
  const reject = await mutate(
    'POST',
    `/api/v1/contributions/${recreate.json().id}/reject`,
    modAuth,
    { reason: 'Receipt is unreadable' },
  );
  assert.equal(reject.statusCode, 200, reject.body);
  assert.equal(reject.json().status, 'rejected');
  assert.equal(
    await client.note.count({
      where: { contributionId: recreate.json().id, body: 'Receipt is unreadable' },
    }),
    1,
  );
  const details = await app.inject({
    method: 'GET',
    url: `/api/v1/contributions/${recreate.json().id}`,
    headers: { cookie: userAuth.cookie },
  });
  assert.equal(details.statusCode, 200);
  assert.equal(details.json().notes[0].body, 'Receipt is unreadable');
});

maybeTest(
  'receipt upload binds once to required participant claim and download is author-only',
  async () => {
    const suffix = randomUUID();
    const password = `password-${suffix}`;
    const moderator = await user(
      `receipt-mod-${suffix}@example.test`,
      password,
      UserRole.moderator,
    );
    const participant = await user(`receipt-user-${suffix}@example.test`, password);
    const other = await user(`receipt-other-${suffix}@example.test`, password);
    const modAuth = await login(moderator.email, password);
    const userAuth = await login(participant.email, password);
    const otherAuth = await login(other.email, password);
    const collectionId = await createCollection(modAuth, [participant.id, other.id], true);

    const bad = await mutate(
      'POST',
      '/api/v1/receipt-uploads',
      userAuth,
      pngUpload().payload,
      pngUpload().headers,
    );
    assert.equal(bad.statusCode, 201, bad.body);
    const uploadId = bad.json().receiptUploadId as string;

    const create = await mutate(
      'POST',
      `/api/v1/collections/${collectionId}/contributions`,
      userAuth,
      { paymentMethod: 'bank_transfer', paymentDate: day(0), receiptUploadId: uploadId },
      { 'idempotency-key': randomUUID() },
    );
    assert.equal(create.statusCode, 201, create.body);
    assert.ok(create.json().receipt);
    const contributionId = create.json().id as string;

    const reuse = await mutate(
      'POST',
      `/api/v1/collections/${collectionId}/contributions`,
      userAuth,
      { paymentMethod: 'bank_transfer', paymentDate: day(0), receiptUploadId: uploadId },
      { 'idempotency-key': randomUUID() },
    );
    assert.equal(reuse.statusCode, 409);

    const metadata = await app.inject({
      method: 'GET',
      url: `/api/v1/contributions/${contributionId}/receipt/metadata`,
      headers: { cookie: userAuth.cookie },
    });
    assert.equal(metadata.statusCode, 200, metadata.body);
    const deniedMetadata = await app.inject({
      method: 'GET',
      url: `/api/v1/contributions/${contributionId}/receipt/metadata`,
      headers: { cookie: otherAuth.cookie },
    });
    assert.equal(deniedMetadata.statusCode, 404);
    const deniedDownload = await app.inject({
      method: 'GET',
      url: `/api/v1/contributions/${contributionId}/receipt`,
      headers: { cookie: otherAuth.cookie },
    });
    assert.equal(deniedDownload.statusCode, 404);
    const foreignDetails = await app.inject({
      method: 'GET',
      url: `/api/v1/contributions/${contributionId}`,
      headers: { cookie: otherAuth.cookie },
    });
    assert.equal(foreignDetails.statusCode, 200);
    assert.ok(!('receipt' in foreignDetails.json()));
    const foreignList = await app.inject({
      method: 'GET',
      url: `/api/v1/collections/${collectionId}/contributions`,
      headers: { cookie: otherAuth.cookie },
    });
    assert.equal(foreignList.statusCode, 200);
    assert.ok(!('receipt' in foreignList.json().items[0]));
    const download = await app.inject({
      method: 'GET',
      url: `/api/v1/contributions/${contributionId}/receipt`,
      headers: { cookie: userAuth.cookie },
    });
    assert.equal(download.statusCode, 200);
    assert.equal(download.headers['content-type'], 'image/png');
  },
);

maybeTest(
  'concurrent claims cannot create two active contributions and wrong magic bytes are rejected',
  async () => {
    const suffix = randomUUID();
    const password = `password-${suffix}`;
    const moderator = await user(`race-mod-${suffix}@example.test`, password, UserRole.moderator);
    const participant = await user(`race-user-${suffix}@example.test`, password);
    const modAuth = await login(moderator.email, password);
    const userAuth = await login(participant.email, password);
    const collectionId = await createCollection(modAuth, [participant.id]);
    const payload = { paymentMethod: 'bank_transfer', paymentDate: day(0) };
    const results = await Promise.all([
      mutate('POST', `/api/v1/collections/${collectionId}/contributions`, userAuth, payload, {
        'idempotency-key': randomUUID(),
      }),
      mutate('POST', `/api/v1/collections/${collectionId}/contributions`, userAuth, payload, {
        'idempotency-key': randomUUID(),
      }),
    ]);
    assert.deepEqual(results.map((item) => item.statusCode).sort(), [201, 409]);
    assert.equal(
      await client.contribution.count({
        where: { collectionId, status: { in: ['pending', 'confirmed'] } },
      }),
      1,
    );

    const boundary = '----badboundary';
    const badPayload = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="bad.png"\r\nContent-Type: image/png\r\n\r\nnot-a-png\r\n--${boundary}--\r\n`,
      ),
    ]);
    const bad = await mutate('POST', '/api/v1/receipt-uploads', userAuth, badPayload, {
      'content-type': `multipart/form-data; boundary=${boundary}`,
    });
    assert.equal(bad.statusCode, 415);
  },
);

maybeTest('staged rules, free amount and moderator confirmed creation work', async () => {
  const suffix = randomUUID();
  const password = `password-${suffix}`;
  const moderator = await user(`stage-mod-${suffix}@example.test`, password, UserRole.moderator);
  const participant = await user(`stage-user-${suffix}@example.test`, password);
  const modAuth = await login(moderator.email, password);
  const userAuth = await login(participant.email, password);
  const create = await mutate('POST', '/api/v1/collections', modAuth, {
    title: 'Staged contributions',
    goal: 'Goal',
    description: '',
    startDate: day(0),
    endDate: day(20),
    type: 'staged',
    amountType: 'free',
    memberUserIds: [participant.id],
    requireReceipt: false,
    paymentMethods: ['bank_transfer', 'cash'],
    stages: [{ endDate: day(1) }, { endDate: day(20) }],
  });
  assert.equal(create.statusCode, 201, create.body);
  const collectionId = create.json().id as string;
  const firstStage = create.json().stages[0].id as string;
  const secondStage = create.json().stages[1].id as string;
  assert.equal(
    (await mutate('POST', `/api/v1/collections/${collectionId}/publish`, modAuth)).statusCode,
    200,
  );

  const missingAmount = await mutate(
    'POST',
    `/api/v1/collections/${collectionId}/contributions`,
    userAuth,
    { stageId: firstStage, paymentMethod: 'bank_transfer', paymentDate: day(0) },
    { 'idempotency-key': randomUUID() },
  );
  assert.equal(missingAmount.statusCode, 400);
  const future = await mutate(
    'POST',
    `/api/v1/collections/${collectionId}/contributions`,
    userAuth,
    { stageId: secondStage, amountMinor: 500, paymentMethod: 'bank_transfer', paymentDate: day(0) },
    { 'idempotency-key': randomUUID() },
  );
  assert.equal(future.statusCode, 409);

  const member = await client.collectionMember.findFirstOrThrow({
    where: { collectionId, userId: participant.id },
  });
  await client.collectionMember.update({
    where: { id: member.id },
    data: { startStageId: secondStage },
  });
  const beforeStartStage = await mutate(
    'POST',
    `/api/v1/collections/${collectionId}/contributions`,
    userAuth,
    { stageId: firstStage, amountMinor: 500, paymentMethod: 'bank_transfer', paymentDate: day(0) },
    { 'idempotency-key': randomUUID() },
  );
  assert.equal(beforeStartStage.statusCode, 409);
  await client.collectionMember.update({
    where: { id: member.id },
    data: { startStageId: firstStage },
  });
  const byModerator = await mutate(
    'POST',
    `/api/v1/collections/${collectionId}/contributions`,
    modAuth,
    {
      memberId: member.id,
      stageId: firstStage,
      amountMinor: 500,
      paymentMethod: 'cash',
      paymentDate: day(0),
    },
    { 'idempotency-key': randomUUID() },
  );
  assert.equal(byModerator.statusCode, 201, byModerator.body);
  assert.equal(byModerator.json().status, 'confirmed');
  assert.equal(byModerator.json().paymentMethod, 'cash');
});

maybeTest(
  'collection lifecycle restricts contribution creation according to BR-PAY-12',
  async () => {
    const suffix = randomUUID();
    const password = `password-${suffix}`;
    const admin = await user(`lifecycle-admin-${suffix}@example.test`, password, UserRole.admin);
    const moderator = await user(
      `lifecycle-mod-${suffix}@example.test`,
      password,
      UserRole.moderator,
    );
    const first = await user(`lifecycle-first-${suffix}@example.test`, password);
    const second = await user(`lifecycle-second-${suffix}@example.test`, password);
    const adminAuth = await login(admin.email, password);
    const modAuth = await login(moderator.email, password);
    const create = await mutate('POST', '/api/v1/collections', modAuth, {
      title: 'Lifecycle contributions',
      goal: 'Goal',
      description: '',
      startDate: day(1),
      endDate: day(10),
      type: 'regular',
      amountType: 'fixed',
      fixedAmountMinor: 1000,
      requireReceipt: false,
      memberUserIds: [first.id, second.id],
    });
    assert.equal(create.statusCode, 201, create.body);
    const collectionId = create.json().id as string;
    assert.equal(
      (await mutate('POST', `/api/v1/collections/${collectionId}/publish`, modAuth)).statusCode,
      200,
    );
    const members = await client.collectionMember.findMany({
      where: { collectionId },
      orderBy: { createdAt: 'asc' },
    });
    const [firstMember, secondMember] = members;
    assert.ok(firstMember);
    assert.ok(secondMember);
    const payload = (memberId: string, paymentDate = day(0)) => ({
      memberId,
      paymentMethod: 'bank_transfer',
      paymentDate,
    });

    const beforeStart = await mutate(
      'POST',
      `/api/v1/collections/${collectionId}/contributions`,
      adminAuth,
      payload(firstMember.id),
      { 'idempotency-key': randomUUID() },
    );
    assert.equal(beforeStart.statusCode, 403);

    await client.collection.update({
      where: { id: collectionId },
      data: {
        startDate: new Date(`${day(-10)}T00:00:00.000Z`),
        endDate: new Date(`${day(-1)}T00:00:00.000Z`),
      },
    });
    const moderatorAfterEnd = await mutate(
      'POST',
      `/api/v1/collections/${collectionId}/contributions`,
      modAuth,
      payload(firstMember.id),
      { 'idempotency-key': randomUUID() },
    );
    assert.equal(moderatorAfterEnd.statusCode, 403);
    const adminAfterEnd = await mutate(
      'POST',
      `/api/v1/collections/${collectionId}/contributions`,
      adminAuth,
      payload(firstMember.id, day(-1)),
      { 'idempotency-key': randomUUID() },
    );
    assert.equal(adminAfterEnd.statusCode, 201, adminAfterEnd.body);

    await client.collection.update({
      where: { id: collectionId },
      data: { status: 'completed', completedAt: new Date() },
    });
    const moderatorCompleted = await mutate(
      'POST',
      `/api/v1/collections/${collectionId}/contributions`,
      modAuth,
      payload(secondMember.id),
      { 'idempotency-key': randomUUID() },
    );
    assert.equal(moderatorCompleted.statusCode, 403);
    const adminCompleted = await mutate(
      'POST',
      `/api/v1/collections/${collectionId}/contributions`,
      adminAuth,
      payload(secondMember.id, day(-1)),
      { 'idempotency-key': randomUUID() },
    );
    assert.equal(adminCompleted.statusCode, 201, adminCompleted.body);
  },
);

maybeTest(
  'paymentDate defaults to UTC today and invalid amount/date input is rejected',
  async () => {
    const suffix = randomUUID();
    const password = `password-${suffix}`;
    const moderator = await user(`date-mod-${suffix}@example.test`, password, UserRole.moderator);
    const participant = await user(`date-user-${suffix}@example.test`, password);
    const modAuth = await login(moderator.email, password);
    const userAuth = await login(participant.email, password);
    const collectionId = await createCollection(modAuth, [participant.id]);

    const created = await mutate(
      'POST',
      `/api/v1/collections/${collectionId}/contributions`,
      userAuth,
      { paymentMethod: 'bank_transfer' },
      { 'idempotency-key': randomUUID() },
    );
    assert.equal(created.statusCode, 201, created.body);
    assert.equal(created.json().paymentDate, day(0));
    const contributionId = created.json().id as string;
    assert.equal(
      (await mutate('POST', `/api/v1/contributions/${contributionId}/revoke`, userAuth)).statusCode,
      200,
    );

    const future = await mutate(
      'POST',
      `/api/v1/collections/${collectionId}/contributions`,
      userAuth,
      { paymentMethod: 'bank_transfer', paymentDate: day(1) },
      { 'idempotency-key': randomUUID() },
    );
    assert.equal(future.statusCode, 400);
    const explicitFixedAmount = await mutate(
      'POST',
      `/api/v1/collections/${collectionId}/contributions`,
      userAuth,
      { amountMinor: 1000, paymentMethod: 'bank_transfer', paymentDate: day(0) },
      { 'idempotency-key': randomUUID() },
    );
    assert.equal(explicitFixedAmount.statusCode, 400);
  },
);

maybeTest(
  'receipt requirement, one-time binding, expiry, replacement and cleanup are enforced',
  async () => {
    const suffix = randomUUID();
    const password = `password-${suffix}`;
    const moderator = await user(
      `replace-mod-${suffix}@example.test`,
      password,
      UserRole.moderator,
    );
    const participant = await user(`replace-user-${suffix}@example.test`, password);
    const other = await user(`replace-other-${suffix}@example.test`, password);
    const modAuth = await login(moderator.email, password);
    const userAuth = await login(participant.email, password);
    const otherAuth = await login(other.email, password);
    const collectionId = await createCollection(modAuth, [participant.id, other.id], true);

    const missing = await mutate(
      'POST',
      `/api/v1/collections/${collectionId}/contributions`,
      userAuth,
      { paymentMethod: 'bank_transfer', paymentDate: day(0) },
      { 'idempotency-key': randomUUID() },
    );
    assert.equal(missing.statusCode, 400);

    const uploadResponse = await mutate(
      'POST',
      '/api/v1/receipt-uploads',
      userAuth,
      pngUpload().payload,
      pngUpload().headers,
    );
    assert.equal(uploadResponse.statusCode, 201, uploadResponse.body);
    const uploadId = uploadResponse.json().receiptUploadId as string;
    const created = await mutate(
      'POST',
      `/api/v1/collections/${collectionId}/contributions`,
      userAuth,
      { paymentMethod: 'bank_transfer', paymentDate: day(0), receiptUploadId: uploadId },
      { 'idempotency-key': randomUUID() },
    );
    assert.equal(created.statusCode, 201, created.body);
    const contributionId = created.json().id as string;
    assert.equal(
      (await mutate('POST', `/api/v1/contributions/${contributionId}/revoke`, userAuth)).statusCode,
      200,
    );

    const reused = await mutate(
      'POST',
      `/api/v1/collections/${collectionId}/contributions`,
      userAuth,
      { paymentMethod: 'bank_transfer', paymentDate: day(0), receiptUploadId: uploadId },
      { 'idempotency-key': randomUUID() },
    );
    assert.equal(reused.statusCode, 400);

    const expiredUpload = await mutate(
      'POST',
      '/api/v1/receipt-uploads',
      userAuth,
      pngUpload('expired.png').payload,
      pngUpload('expired.png').headers,
    );
    const expiredId = expiredUpload.json().receiptUploadId as string;
    await client.receiptUpload.update({
      where: { id: expiredId },
      data: {
        createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
        expiresAt: new Date(Date.now() - 60 * 60 * 1000),
      },
    });
    const expired = await mutate(
      'POST',
      `/api/v1/collections/${collectionId}/contributions`,
      userAuth,
      { paymentMethod: 'bank_transfer', paymentDate: day(0), receiptUploadId: expiredId },
      { 'idempotency-key': randomUUID() },
    );
    assert.equal(expired.statusCode, 400);

    const secondUpload = await mutate(
      'POST',
      '/api/v1/receipt-uploads',
      userAuth,
      pngUpload('second.png').payload,
      pngUpload('second.png').headers,
    );
    const secondId = secondUpload.json().receiptUploadId as string;
    const recreated = await mutate(
      'POST',
      `/api/v1/collections/${collectionId}/contributions`,
      userAuth,
      { paymentMethod: 'bank_transfer', paymentDate: day(0), receiptUploadId: secondId },
      { 'idempotency-key': randomUUID() },
    );
    assert.equal(recreated.statusCode, 201, recreated.body);
    const pendingId = recreated.json().id as string;

    const deniedReplace = await mutate(
      'PUT',
      `/api/v1/contributions/${pendingId}/receipt`,
      otherAuth,
      pngUpload('other.png').payload,
      pngUpload('other.png').headers,
    );
    assert.equal(deniedReplace.statusCode, 404);
    const pdf = multipartUpload('replacement.pdf', 'application/pdf', Buffer.from('%PDF-1.4\n'));
    const replaced = await mutate(
      'PUT',
      `/api/v1/contributions/${pendingId}/receipt`,
      userAuth,
      pdf.payload,
      pdf.headers,
    );
    assert.equal(replaced.statusCode, 200, replaced.body);
    assert.equal(replaced.json().contentType, 'application/pdf');
    const moderatorReplacement = multipartUpload(
      'moderator.png',
      'image/png',
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 4, 5]),
    );
    const replacedByModerator = await mutate(
      'PUT',
      `/api/v1/contributions/${pendingId}/receipt`,
      modAuth,
      moderatorReplacement.payload,
      moderatorReplacement.headers,
    );
    assert.equal(replacedByModerator.statusCode, 200, replacedByModerator.body);
    assert.equal(replacedByModerator.json().contentType, 'image/png');
    assert.equal(
      (await mutate('POST', `/api/v1/contributions/${pendingId}/confirm`, modAuth)).statusCode,
      200,
    );
    const replaceAfterConfirm = await mutate(
      'PUT',
      `/api/v1/contributions/${pendingId}/receipt`,
      userAuth,
      pdf.payload,
      pdf.headers,
    );
    assert.equal(replaceAfterConfirm.statusCode, 409);

    const cleanupUpload = await mutate(
      'POST',
      '/api/v1/receipt-uploads',
      userAuth,
      pngUpload('cleanup.png').payload,
      pngUpload('cleanup.png').headers,
    );
    const cleanupId = cleanupUpload.json().receiptUploadId as string;
    const stored = await client.receiptUpload.update({
      where: { id: cleanupId },
      data: {
        createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
        expiresAt: new Date(Date.now() - 60 * 60 * 1000),
      },
    });
    const { ReceiptUploadCleanupService } = await import(
      '../src/receipts/receipt-upload-cleanup.service.js'
    );
    const { ReceiptStorageService } = await import('../src/receipts/receipt-storage.service.js');
    const storage = new ReceiptStorageService(createTestConfig(databaseUrl as string));
    const cleanup = new ReceiptUploadCleanupService(database, storage);
    assert.ok((await cleanup.cleanupExpiredUploads()) >= 2);
    assert.equal(await client.receiptUpload.count({ where: { id: cleanupId } }), 0);
    await assert.rejects(storage.get(stored.objectKey));
  },
);

maybeTest(
  'receipt upload accepts all allowed types and rejects executable and oversized files',
  async () => {
    const suffix = randomUUID();
    const password = `password-${suffix}`;
    const participant = await user(`types-user-${suffix}@example.test`, password);
    const userAuth = await login(participant.email, password);
    const cases = [
      ['receipt.jpg', 'image/jpeg', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2])],
      [
        'receipt.png',
        'image/png',
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]),
      ],
      [
        'receipt.heic',
        'image/heic',
        Buffer.concat([Buffer.alloc(4), Buffer.from('ftypheic'), Buffer.from([1])]),
      ],
      ['receipt.pdf', 'application/pdf', Buffer.from('%PDF-1.7\n')],
    ] as const;
    for (const [filename, mime, bytes] of cases) {
      const upload = multipartUpload(filename, mime, bytes);
      const response = await mutate(
        'POST',
        '/api/v1/receipt-uploads',
        userAuth,
        upload.payload,
        upload.headers,
      );
      assert.equal(response.statusCode, 201, `${filename}: ${response.body}`);
    }

    const executable = multipartUpload(
      'receipt.pdf',
      'application/pdf',
      Buffer.from('MZ executable'),
    );
    const executableResponse = await mutate(
      'POST',
      '/api/v1/receipt-uploads',
      userAuth,
      executable.payload,
      executable.headers,
    );
    assert.equal(executableResponse.statusCode, 415);

    const oversizedContent = Buffer.alloc(10 * 1024 * 1024 + 1, 1);
    oversizedContent[0] = 0x89;
    oversizedContent[1] = 0x50;
    oversizedContent[2] = 0x4e;
    oversizedContent[3] = 0x47;
    oversizedContent[4] = 0x0d;
    oversizedContent[5] = 0x0a;
    oversizedContent[6] = 0x1a;
    oversizedContent[7] = 0x0a;
    const oversized = multipartUpload('oversized.png', 'image/png', oversizedContent);
    const oversizedResponse = await mutate(
      'POST',
      '/api/v1/receipt-uploads',
      userAuth,
      oversized.payload,
      oversized.headers,
    );
    assert.equal(oversizedResponse.statusCode, 413);
  },
);

maybeTest('all invalid contribution status transitions are rejected', async () => {
  const suffix = randomUUID();
  const password = `password-${suffix}`;
  const moderator = await user(
    `transitions-mod-${suffix}@example.test`,
    password,
    UserRole.moderator,
  );
  const participant = await user(`transitions-user-${suffix}@example.test`, password);
  const modAuth = await login(moderator.email, password);
  const userAuth = await login(participant.email, password);
  const collectionId = await createCollection(modAuth, [participant.id]);
  const createPending = async () => {
    const response = await mutate(
      'POST',
      `/api/v1/collections/${collectionId}/contributions`,
      userAuth,
      { paymentMethod: 'bank_transfer', paymentDate: day(0) },
      { 'idempotency-key': randomUUID() },
    );
    assert.equal(response.statusCode, 201, response.body);
    return response.json().id as string;
  };

  const firstId = await createPending();
  assert.equal(
    (await mutate('POST', `/api/v1/contributions/${firstId}/confirm`, userAuth)).statusCode,
    403,
  );
  assert.equal(
    (await mutate('POST', `/api/v1/contributions/${firstId}/reject`, userAuth, {})).statusCode,
    403,
  );
  assert.equal(
    (await mutate('POST', `/api/v1/contributions/${firstId}/revoke`, modAuth)).statusCode,
    409,
  );
  assert.equal(
    (await mutate('POST', `/api/v1/contributions/${firstId}/revoke`, userAuth)).statusCode,
    200,
  );
  assert.equal(
    (await mutate('POST', `/api/v1/contributions/${firstId}/confirm`, modAuth)).statusCode,
    409,
  );

  const rejectedId = await createPending();
  assert.equal(
    (await mutate('POST', `/api/v1/contributions/${rejectedId}/reject`, modAuth, {})).statusCode,
    200,
  );
  assert.equal(
    (await mutate('POST', `/api/v1/contributions/${rejectedId}/confirm`, modAuth)).statusCode,
    409,
  );
  assert.equal(
    (await mutate('POST', `/api/v1/contributions/${rejectedId}/revoke`, modAuth)).statusCode,
    409,
  );

  const confirmedId = await createPending();
  assert.equal(
    (await mutate('POST', `/api/v1/contributions/${confirmedId}/confirm`, modAuth)).statusCode,
    200,
  );
  assert.equal(
    (await mutate('POST', `/api/v1/contributions/${confirmedId}/confirm`, modAuth)).statusCode,
    409,
  );
  assert.equal(
    (await mutate('POST', `/api/v1/contributions/${confirmedId}/reject`, modAuth, {})).statusCode,
    409,
  );
  assert.equal(
    (await mutate('POST', `/api/v1/contributions/${confirmedId}/revoke`, userAuth)).statusCode,
    409,
  );
  assert.equal(
    (await mutate('POST', `/api/v1/contributions/${confirmedId}/revoke`, modAuth)).statusCode,
    200,
  );

  const transitionEvents = await client.auditEvent.count({
    where: {
      collectionId,
      objectType: 'contribution',
      eventType: {
        in: [
          'contribution.claim_revoked_by_participant',
          'contribution.mark_revoked_by_moderator',
          'contribution.confirmed',
          'contribution.rejected',
        ],
      },
    },
  });
  assert.equal(transitionEvents, 4);
});

maybeTest('paymentDate outside the collection window is rejected for all roles', async () => {
  const suffix = randomUUID();
  const password = `password-${suffix}`;
  const admin = await user(`window-admin-${suffix}@example.test`, password, UserRole.admin);
  const auth = await login(admin.email, password);
  const create = await mutate('POST', '/api/v1/collections', auth, {
    title: 'Window collection',
    goal: 'Goal',
    description: '',
    startDate: day(0),
    endDate: day(10),
    type: 'regular',
    amountType: 'fixed',
    fixedAmountMinor: 1000,
    requireReceipt: false,
    memberUserIds: [admin.id],
  });
  assert.equal(create.statusCode, 201, create.body);
  const collectionId = create.json().id as string;
  assert.equal(
    (await mutate('POST', `/api/v1/collections/${collectionId}/publish`, auth)).statusCode,
    200,
  );
  const member = create.json().members[0] as { id: string };

  const beforeStart = await mutate(
    'POST',
    `/api/v1/collections/${collectionId}/contributions`,
    auth,
    { memberId: member.id, paymentMethod: 'bank_transfer', paymentDate: day(-1) },
    { 'idempotency-key': randomUUID() },
  );
  assert.equal(beforeStart.statusCode, 400, beforeStart.body);

  const inWindow = await mutate(
    'POST',
    `/api/v1/collections/${collectionId}/contributions`,
    auth,
    { memberId: member.id, paymentMethod: 'bank_transfer', paymentDate: day(0) },
    { 'idempotency-key': randomUUID() },
  );
  assert.equal(inWindow.statusCode, 201, inWindow.body);

  // Move the collection entirely into the past: even an admin cannot record
  // a paymentDate later than the collection end date.
  await client.collection.update({
    where: { id: collectionId },
    data: {
      startDate: new Date(`${day(-10)}T00:00:00.000Z`),
      endDate: new Date(`${day(-5)}T00:00:00.000Z`),
    },
  });
  const afterEnd = await mutate(
    'POST',
    `/api/v1/collections/${collectionId}/contributions`,
    auth,
    { memberId: member.id, paymentMethod: 'bank_transfer', paymentDate: day(0) },
    { 'idempotency-key': randomUUID() },
  );
  assert.equal(afterEnd.statusCode, 400, afterEnd.body);

  const atEnd = await mutate(
    'POST',
    `/api/v1/collections/${collectionId}/contributions`,
    auth,
    { memberId: member.id, paymentMethod: 'bank_transfer', paymentDate: day(-5) },
    { 'idempotency-key': randomUUID() },
  );
  assert.equal(atEnd.statusCode, 409, atEnd.body);

  // Leave no expired active collection behind: the completion sweep test
  // counts them across the shared test database.
  await client.collection.update({
    where: { id: collectionId },
    data: { status: 'completed', completedAt: new Date() },
  });
});
