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
    ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }),
  });
}
async function get(url: string, auth: { cookie: string }) {
  return app.inject({ method: 'GET', url, headers: { cookie: auth.cookie } });
}
async function createCollection(
  auth: { cookie: string; csrf: string },
  input: Record<string, unknown>,
) {
  const response = await mutate('POST', '/api/v1/collections', auth, {
    title: 'Visibility collection',
    goal: 'Goal',
    description: 'Description',
    startDate: day(0),
    endDate: day(10),
    type: 'regular',
    amountType: 'fixed',
    fixedAmountMinor: 1000,
    requireReceipt: false,
    access: 'open',
    ...input,
  });
  assert.equal(response.statusCode, 201, response.body);
  const collectionId = response.json().id as string;
  const publish = await mutate('POST', `/api/v1/collections/${collectionId}/publish`, auth);
  assert.equal(publish.statusCode, 200, publish.body);
  return { collectionId, created: response.json() };
}
async function createOwnClaim(
  auth: { cookie: string; csrf: string },
  collectionId: string,
  extra: Record<string, unknown> = {},
) {
  const response = await mutate(
    'POST',
    `/api/v1/collections/${collectionId}/contributions`,
    auth,
    { paymentMethod: 'bank_transfer', paymentDate: day(0), ...extra },
    { 'idempotency-key': randomUUID() },
  );
  assert.equal(response.statusCode, 201, response.body);
  return response.json();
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

maybeTest('notes can be created, updated and soft-deleted by moderator with audit', async () => {
  const suffix = randomUUID();
  const password = `password-${suffix}`;
  const moderator = await user(`notes-mod-${suffix}@example.test`, password, UserRole.moderator);
  const admin = await user(`notes-admin-${suffix}@example.test`, password, UserRole.admin);
  const participant = await user(`notes-user-${suffix}@example.test`, password);
  const modAuth = await login(moderator.email, password);
  const adminAuth = await login(admin.email, password);
  const userAuth = await login(participant.email, password);
  const { collectionId } = await createCollection(modAuth, {
    memberUserIds: [participant.id],
    access: 'closed',
  });
  const contribution = await createOwnClaim(userAuth, collectionId);

  const denied = await mutate('POST', `/api/v1/contributions/${contribution.id}/notes`, userAuth, {
    body: 'Participant cannot write',
  });
  assert.equal(denied.statusCode, 403);
  const created = await mutate('POST', `/api/v1/contributions/${contribution.id}/notes`, modAuth, {
    body: 'Initial review note',
  });
  assert.equal(created.statusCode, 201, created.body);
  const noteId = created.json().id as string;

  const updated = await mutate('PATCH', `/api/v1/notes/${noteId}`, modAuth, {
    body: 'Updated review note',
  });
  assert.equal(updated.statusCode, 200, updated.body);
  assert.equal(updated.json().body, 'Updated review note');
  const visible = await get(`/api/v1/contributions/${contribution.id}`, userAuth);
  assert.equal(visible.statusCode, 200);
  assert.equal(visible.json().notes[0].body, 'Updated review note');

  const deleted = await mutate('DELETE', `/api/v1/notes/${noteId}`, modAuth);
  assert.equal(deleted.statusCode, 204);
  const afterDelete = await get(`/api/v1/contributions/${contribution.id}`, userAuth);
  assert.equal(afterDelete.json().notes.length, 0);
  const auditEvents = await client.auditEvent.findMany({
    where: { objectType: 'note', objectId: noteId },
    orderBy: { occurredAt: 'asc' },
  });
  assert.deepEqual(
    auditEvents.map((event) => event.eventType),
    ['contribution.note_added', 'contribution.note_updated', 'contribution.note_deleted'],
  );
  assert.equal((auditEvents[1]?.before as { body?: string } | null)?.body, 'Initial review note');
  assert.equal((auditEvents[1]?.after as { body?: string } | null)?.body, 'Updated review note');

  const complete = await mutate('POST', `/api/v1/collections/${collectionId}/complete`, modAuth);
  assert.equal(complete.statusCode, 200, complete.body);
  const moderatorAfterComplete = await mutate(
    'POST',
    `/api/v1/contributions/${contribution.id}/notes`,
    modAuth,
    { body: 'Moderator cannot write after completion' },
  );
  assert.equal(moderatorAfterComplete.statusCode, 403);
  const adminAfterComplete = await mutate(
    'POST',
    `/api/v1/contributions/${contribution.id}/notes`,
    adminAuth,
    { body: 'Admin can write after completion' },
  );
  assert.equal(adminAfterComplete.statusCode, 201, adminAfterComplete.body);
});

maybeTest(
  'collection detail and list enforce participant, moderator and public projections',
  async () => {
    const suffix = randomUUID();
    const password = `password-${suffix}`;
    const moderator = await user(`vis-mod-${suffix}@example.test`, password, UserRole.moderator);
    const admin = await user(`vis-admin-${suffix}@example.test`, password, UserRole.admin);
    const first = await user(`vis-first-${suffix}@example.test`, password);
    const second = await user(`vis-second-${suffix}@example.test`, password);
    const outsider = await user(`vis-outsider-${suffix}@example.test`, password);
    const modAuth = await login(moderator.email, password);
    const adminAuth = await login(admin.email, password);
    const firstAuth = await login(first.email, password);
    const outsiderAuth = await login(outsider.email, password);
    const { collectionId, created } = await createCollection(modAuth, {
      memberUserIds: [first.id, second.id],
      access: 'open',
      visibility: { members: true, amounts: true, comments: true },
      paymentMethods: ['bank_transfer', 'cash'],
    });
    const memberByUser = new Map(
      created.members.map((member: { userId?: string; user: { id: string }; id: string }) => [
        member.user.id,
        member.id,
      ]),
    );
    const firstContribution = await createOwnClaim(firstAuth, collectionId);
    const secondContributionResponse = await mutate(
      'POST',
      `/api/v1/collections/${collectionId}/contributions`,
      modAuth,
      {
        memberId: memberByUser.get(second.id),
        paymentMethod: 'cash',
        paymentDate: day(0),
      },
      { 'idempotency-key': randomUUID() },
    );
    assert.equal(secondContributionResponse.statusCode, 201, secondContributionResponse.body);
    const secondContribution = secondContributionResponse.json();
    for (const contribution of [firstContribution, secondContribution]) {
      const note = await mutate('POST', `/api/v1/contributions/${contribution.id}/notes`, modAuth, {
        body: `Note for ${contribution.id}`,
      });
      assert.equal(note.statusCode, 201, note.body);
    }

    const publicDetail = await get(`/api/v1/collections/${collectionId}`, outsiderAuth);
    assert.equal(publicDetail.statusCode, 200, publicDetail.body);
    assert.equal(publicDetail.json().memberCount, 2);
    assert.equal(publicDetail.json().title, 'Visibility collection');
    for (const field of [
      'access',
      'visibility',
      'requireReceipt',
      'authorUserId',
      'members',
      'contributions',
      'totals',
      'pendingContributions',
    ]) {
      assert.ok(!(field in publicDetail.json()), `${field} leaked to public projection`);
    }

    const closed = await createCollection(modAuth, {
      title: 'Closed collection',
      memberUserIds: [first.id],
      access: 'closed',
    });
    assert.equal(
      (await get(`/api/v1/collections/${closed.collectionId}`, outsiderAuth)).statusCode,
      404,
    );
    const outsiderList = await get('/api/v1/collections', outsiderAuth);
    assert.equal(outsiderList.statusCode, 200);
    assert.ok(
      outsiderList.json().items.some((item: { id: string }) => item.id === collectionId),
      'open collection is not listed',
    );
    assert.ok(
      !outsiderList.json().items.some((item: { id: string }) => item.id === closed.collectionId),
      'closed collection leaked in list',
    );
    const publicListItem = outsiderList
      .json()
      .items.find((item: { id: string }) => item.id === collectionId);
    assert.ok(publicListItem);
    assert.ok(!('visibility' in publicListItem));
    assert.ok(!('authorUserId' in publicListItem));
    const draft = await mutate('POST', '/api/v1/collections', modAuth, {
      title: 'Draft visibility probe',
      goal: 'Goal',
      description: '',
      startDate: day(0),
      endDate: day(5),
      type: 'regular',
      amountType: 'fixed',
      fixedAmountMinor: 100,
      access: 'open',
      memberUserIds: [],
    });
    assert.equal(draft.statusCode, 201, draft.body);
    const outsiderListAfterDraft = await get('/api/v1/collections', outsiderAuth);
    assert.ok(
      !outsiderListAfterDraft
        .json()
        .items.some((item: { id: string }) => item.id === draft.json().id),
      'draft collection leaked in public list',
    );

    let detail = await get(`/api/v1/collections/${collectionId}`, firstAuth);
    assert.equal(detail.statusCode, 200, detail.body);
    assert.equal(detail.json().members.length, 2);
    assert.equal(detail.json().contributions.length, 2);
    let otherContribution = detail
      .json()
      .contributions.find((item: { userId: string }) => item.userId === second.id);
    assert.ok(otherContribution);
    assert.equal(otherContribution.amountMinor, 1000);
    assert.equal(otherContribution.notes.length, 1);
    assert.ok(!('receipt' in otherContribution));
    assert.equal(detail.json().totals.confirmedAmountMinor, 1000);
    assert.equal(detail.json().totals.pendingAmountMinor, 1000);
    assert.ok(!('pendingContributions' in detail.json()));

    const hideCommentsOnly = await mutate('PATCH', `/api/v1/collections/${collectionId}`, modAuth, {
      visibility: { members: true, amounts: true, comments: false },
    });
    assert.equal(hideCommentsOnly.statusCode, 200, hideCommentsOnly.body);
    detail = await get(`/api/v1/collections/${collectionId}`, firstAuth);
    otherContribution = detail
      .json()
      .contributions.find((item: { userId: string }) => item.userId === second.id);
    assert.equal(otherContribution.amountMinor, 1000);
    assert.ok(!('notes' in otherContribution));

    const hideAmountsOnly = await mutate('PATCH', `/api/v1/collections/${collectionId}`, modAuth, {
      visibility: { members: true, amounts: false, comments: true },
    });
    assert.equal(hideAmountsOnly.statusCode, 200, hideAmountsOnly.body);
    detail = await get(`/api/v1/collections/${collectionId}`, firstAuth);
    otherContribution = detail
      .json()
      .contributions.find((item: { userId: string }) => item.userId === second.id);
    assert.ok(!('amountMinor' in otherContribution));
    assert.equal(otherContribution.notes.length, 1);

    const restrictAmounts = await mutate('PATCH', `/api/v1/collections/${collectionId}`, modAuth, {
      visibility: { members: true, amounts: false, comments: false },
    });
    assert.equal(restrictAmounts.statusCode, 200, restrictAmounts.body);
    detail = await get(`/api/v1/collections/${collectionId}`, firstAuth);
    otherContribution = detail
      .json()
      .contributions.find((item: { userId: string }) => item.userId === second.id);
    assert.ok(otherContribution);
    assert.ok(!('amountMinor' in otherContribution));
    assert.ok(!('notes' in otherContribution));
    const ownContribution = detail
      .json()
      .contributions.find((item: { userId: string }) => item.userId === first.id);
    assert.equal(ownContribution.amountMinor, 1000);
    assert.equal(ownContribution.notes.length, 1);
    assert.ok(!('confirmedAmountMinor' in detail.json().totals));
    assert.ok(!('pendingAmountMinor' in detail.json().totals));
    assert.equal(detail.json().totals.paidMemberCount, 1);
    assert.equal(detail.json().totals.unpaidMemberCount, 1);
    const contributionList = await get(
      `/api/v1/collections/${collectionId}/contributions`,
      firstAuth,
    );
    const listedOther = contributionList
      .json()
      .items.find((item: { userId: string }) => item.userId === second.id);
    assert.ok(listedOther);
    assert.ok(!('amountMinor' in listedOther));
    const foreignContribution = await get(
      `/api/v1/contributions/${secondContribution.id}`,
      firstAuth,
    );
    assert.equal(foreignContribution.statusCode, 200);
    assert.ok(!('amountMinor' in foreignContribution.json()));
    assert.ok(!('notes' in foreignContribution.json()));

    const hideMembers = await mutate('PATCH', `/api/v1/collections/${collectionId}`, modAuth, {
      visibility: { members: false, amounts: false, comments: false },
    });
    assert.equal(hideMembers.statusCode, 200, hideMembers.body);
    detail = await get(`/api/v1/collections/${collectionId}`, firstAuth);
    assert.ok(!('members' in detail.json()));
    assert.ok(!('confirmedAmountMinor' in detail.json().totals));
    assert.equal(detail.json().totals.paidMemberCount, 1);
    assert.equal(detail.json().totals.unpaidMemberCount, 1);
    assert.equal(detail.json().contributions.length, 1);
    assert.equal(detail.json().contributions[0].userId, first.id);

    const adminDetail = await get(`/api/v1/collections/${collectionId}`, adminAuth);
    assert.equal(adminDetail.statusCode, 200);
    assert.equal(adminDetail.json().members.length, 2);
    assert.equal(adminDetail.json().contributions.length, 2);
    assert.equal(adminDetail.json().totals.confirmedAmountMinor, 1000);
    assert.equal(adminDetail.json().pendingContributions.length, 1);

    const moderatorDetail = await get(`/api/v1/collections/${collectionId}`, modAuth);
    assert.equal(moderatorDetail.statusCode, 200);
    assert.equal(moderatorDetail.json().members.length, 2);
    assert.equal(moderatorDetail.json().contributions.length, 2);
    assert.equal(moderatorDetail.json().totals.confirmedAmountMinor, 1000);
    assert.equal(moderatorDetail.json().pendingContributions.length, 1);
    assert.equal(moderatorDetail.json().pendingContributions[0].id, firstContribution.id);
    assert.ok('amountMinor' in moderatorDetail.json().pendingContributions[0]);
  },
);

maybeTest('former regular-collection member receives only the public projection', async () => {
  const suffix = randomUUID();
  const password = `password-${suffix}`;
  const moderator = await user(
    `regformer-mod-${suffix}@example.test`,
    password,
    UserRole.moderator,
  );
  const participant = await user(`regformer-user-${suffix}@example.test`, password);
  const modAuth = await login(moderator.email, password);
  const userAuth = await login(participant.email, password);
  const { collectionId, created } = await createCollection(modAuth, {
    title: 'Former regular member collection',
    memberUserIds: [participant.id],
    access: 'open',
  });
  const memberId = created.members[0].id as string;
  const claim = await createOwnClaim(userAuth, collectionId);
  const reject = await mutate('POST', `/api/v1/contributions/${claim.id}/reject`, modAuth, {
    reason: 'Rejected before removal',
  });
  assert.equal(reject.statusCode, 200, reject.body);
  const removed = await mutate(
    'DELETE',
    `/api/v1/collections/${collectionId}/members/${memberId}`,
    modAuth,
  );
  assert.equal(removed.statusCode, 204, removed.body);

  const detail = await get(`/api/v1/collections/${collectionId}`, userAuth);
  assert.equal(detail.statusCode, 200, detail.body);
  assert.equal(detail.json().memberCount, 0);
  for (const field of ['members', 'contributions', 'totals', 'pendingContributions']) {
    assert.ok(!(field in detail.json()), `${field} leaked to former regular member`);
  }
  const contribution = await get(`/api/v1/contributions/${claim.id}`, userAuth);
  assert.equal(contribution.statusCode, 404);

  const close = await mutate('PATCH', `/api/v1/collections/${collectionId}`, modAuth, {
    access: 'closed',
  });
  assert.equal(close.statusCode, 200, close.body);
  assert.equal((await get(`/api/v1/collections/${collectionId}`, userAuth)).statusCode, 404);
});

maybeTest('staged totals and former-member contribution cutoff are enforced', async () => {
  const suffix = randomUUID();
  const password = `password-${suffix}`;
  const moderator = await user(`former-mod-${suffix}@example.test`, password, UserRole.moderator);
  const first = await user(`former-first-${suffix}@example.test`, password);
  const second = await user(`former-second-${suffix}@example.test`, password);
  const modAuth = await login(moderator.email, password);
  const firstAuth = await login(first.email, password);
  const secondAuth = await login(second.email, password);
  const { collectionId, created } = await createCollection(modAuth, {
    title: 'Former member staged collection',
    memberUserIds: [first.id, second.id],
    access: 'closed',
    type: 'staged',
    fixedAmountMinor: undefined,
    visibility: { members: true, amounts: true, comments: true },
    paymentMethods: ['bank_transfer', 'cash'],
    stages: [
      { endDate: day(5), fixedAmountMinor: 1000 },
      { endDate: day(10), fixedAmountMinor: 2000 },
    ],
  });
  const firstStage = created.stages[0];
  const secondStage = created.stages[1];
  await client.collection.update({
    where: { id: collectionId },
    data: { startDate: new Date(`${day(-2)}T00:00:00.000Z`) },
  });
  await client.stage.update({
    where: { id: firstStage.id },
    data: {
      startDate: new Date(`${day(-2)}T00:00:00.000Z`),
      endDate: new Date(`${day(-1)}T00:00:00.000Z`),
    },
  });
  await client.stage.update({
    where: { id: secondStage.id },
    data: { startDate: new Date(`${day(0)}T00:00:00.000Z`) },
  });
  const memberByUser = new Map(
    created.members.map((member: { user: { id: string }; id: string }) => [
      member.user.id,
      member.id,
    ]),
  );
  const firstStageOne = await mutate(
    'POST',
    `/api/v1/collections/${collectionId}/contributions`,
    modAuth,
    {
      memberId: memberByUser.get(first.id),
      stageId: firstStage.id,
      paymentMethod: 'cash',
      paymentDate: day(0),
    },
    { 'idempotency-key': randomUUID() },
  );
  assert.equal(firstStageOne.statusCode, 201, firstStageOne.body);
  const secondClaim = await createOwnClaim(secondAuth, collectionId, { stageId: firstStage.id });

  const moderatorBeforeRemoval = await get(`/api/v1/collections/${collectionId}`, modAuth);
  assert.equal(moderatorBeforeRemoval.json().totals.confirmedAmountMinor, 1000);
  assert.equal(moderatorBeforeRemoval.json().totals.pendingAmountMinor, 1000);
  assert.equal(moderatorBeforeRemoval.json().totals.paidMemberCount, 1);
  assert.equal(moderatorBeforeRemoval.json().totals.unpaidMemberCount, 1);
  const stageOneTotals = moderatorBeforeRemoval
    .json()
    .totals.stages.find((item: { stageId: string }) => item.stageId === firstStage.id);
  assert.equal(stageOneTotals.paidMemberCount, 1);
  assert.equal(stageOneTotals.unpaidMemberCount, 1);

  const removed = await mutate(
    'DELETE',
    `/api/v1/collections/${collectionId}/members/${memberByUser.get(second.id)}`,
    modAuth,
  );
  assert.equal(removed.statusCode, 204, removed.body);
  const firstStageTwo = await createOwnClaim(firstAuth, collectionId, { stageId: secondStage.id });
  const forbiddenClaim = await mutate(
    'POST',
    `/api/v1/collections/${collectionId}/contributions`,
    secondAuth,
    { stageId: secondStage.id, paymentMethod: 'bank_transfer', paymentDate: day(0) },
    { 'idempotency-key': randomUUID() },
  );
  assert.equal(forbiddenClaim.statusCode, 404);

  const formerDetail = await get(`/api/v1/collections/${collectionId}`, secondAuth);
  assert.equal(formerDetail.statusCode, 200, formerDetail.body);
  const visibleIds = formerDetail.json().contributions.map((item: { id: string }) => item.id);
  assert.ok(visibleIds.includes(secondClaim.id));
  assert.ok(visibleIds.includes(firstStageOne.json().id));
  assert.ok(!visibleIds.includes(firstStageTwo.id));
  const formerList = await get('/api/v1/collections', secondAuth);
  assert.ok(
    formerList.json().items.some((item: { id: string }) => item.id === collectionId),
    'former staged member cannot list the closed collection',
  );
  const foreignAfterRemoval = await get(`/api/v1/contributions/${firstStageTwo.id}`, secondAuth);
  assert.equal(foreignAfterRemoval.statusCode, 404);
});

maybeTest(
  'former staged member sees the same contributions in list and card (BR-MBR-07)',
  async () => {
    const suffix = randomUUID();
    const password = `pw-${suffix}`;
    const moderator = await user(`vis-mod-${suffix}@example.test`, password, UserRole.moderator);
    const former = await user(`vis-former-${suffix}@example.test`, password);
    const other = await user(`vis-other-${suffix}@example.test`, password);
    const modAuth = await login(moderator.email, password);
    const formerAuth = await login(former.email, password);

    const create = await mutate('POST', '/api/v1/collections', modAuth, {
      title: 'Former staged visibility',
      goal: 'Goal',
      description: '',
      startDate: day(0),
      endDate: day(20),
      type: 'staged',
      amountType: 'fixed',
      visibilityMembers: true,
      visibilityAmounts: true,
      visibilityComments: true,
      memberUserIds: [former.id, other.id],
      stages: [
        { endDate: day(10), fixedAmountMinor: 100 },
        { endDate: day(20), fixedAmountMinor: 200 },
      ],
    });
    assert.equal(create.statusCode, 201, create.body);
    const collectionId = create.json().id as string;
    assert.equal(
      (await mutate('POST', `/api/v1/collections/${collectionId}/publish`, modAuth)).statusCode,
      200,
    );

    // The other member contributes; the contribution must stay visible to the
    // former member in every endpoint.
    const otherMember = await client.collectionMember.findFirstOrThrow({
      where: { collectionId, userId: other.id },
    });
    const contribution = await client.contribution.create({
      data: {
        collectionId,
        memberId: otherMember.id,
        userId: other.id,
        createdByUserId: other.id,
        amountMinor: 100,
        paymentMethod: 'bank_transfer',
        paymentDate: new Date(`${day(0)}T00:00:00.000Z`),
        status: 'confirmed',
        idempotencyKey: randomUUID(),
      },
    });

    // Remove the former member, then verify list/card/single-get consistency.
    const formerMember = await client.collectionMember.findFirstOrThrow({
      where: { collectionId, userId: former.id },
    });
    const remove = await mutate(
      'DELETE',
      `/api/v1/collections/${collectionId}/members/${formerMember.id}`,
      modAuth,
    );
    assert.equal(remove.statusCode, 204, remove.body);

    const card = await get(`/api/v1/collections/${collectionId}`, formerAuth);
    assert.equal(card.statusCode, 200, card.body);
    const cardContribution = (card.json().contributions as { id: string }[]).find(
      (item) => item.id === contribution.id,
    );
    assert.ok(cardContribution, 'card must show the contribution');

    const list = await get(`/api/v1/collections/${collectionId}/contributions`, formerAuth);
    assert.equal(list.statusCode, 200, list.body);
    const listContribution = (list.json().items as { id: string }[]).find(
      (item) => item.id === contribution.id,
    );
    assert.ok(listContribution, 'list must show the same contribution as the card');

    const single = await get(`/api/v1/contributions/${contribution.id}`, formerAuth);
    assert.equal(single.statusCode, 200, single.body);
  },
);
