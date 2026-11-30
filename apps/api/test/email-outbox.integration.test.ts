import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { generateOpaqueToken, hashOpaqueToken } from '../src/auth/token.js';
import { DatabaseService } from '../src/database/database.service.js';
import { EmailOutboxWorkerService } from '../src/email/email-outbox-worker.service.js';
import { InvitationStatus, type PrismaClient, UserStatus } from '../src/generated/prisma/client.js';
import { encryptTokenForOutbox, tokenEncryptionKey } from '../src/security/token-encryption.js';
import { createTestConfig } from './test-config.js';

const databaseUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
const maybeTest = databaseUrl ? test : test.skip;

let database: DatabaseService;
let client: PrismaClient;

before(() => {
  if (!databaseUrl) return;
  database = new DatabaseService(createTestConfig(databaseUrl));
  client = database.getClient();
});

after(async () => {
  await database?.onModuleDestroy();
});

async function waitForMail(email: string): Promise<string> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const response = await fetch(`http://127.0.0.1:8025/api/v1/messages?limit=50`);
    assert.equal(response.ok, true);
    const body = (await response.json()) as {
      messages: Array<{ ID: string; To: Array<{ Address: string }> }>;
    };
    const message = body.messages.find((item) =>
      item.To.some((recipient) => recipient.Address.toLowerCase() === email),
    );
    if (message) {
      const messageResponse = await fetch(`http://127.0.0.1:8025/api/v1/message/${message.ID}`);
      return messageResponse.text();
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('email was not delivered to Mailpit');
}

maybeTest('email outbox worker sends a valid invitation email through SMTP', async () => {
  const suffix = randomUUID();
  const email = `mail-${suffix}@example.test`;
  const token = generateOpaqueToken();
  await client.user.create({
    data: { email, displayName: 'Mail User', status: UserStatus.invited },
  });
  const invitation = await client.invitation.create({
    data: {
      email,
      displayName: 'Mail User',
      tokenHash: hashOpaqueToken(token),
      status: InvitationStatus.active,
      expiresAt: new Date(Date.now() + 60_000),
      createdByUserId: (await client.user.findFirstOrThrow({ where: { email } })).id,
    },
  });
  const outbox = await client.outboxEvent.create({
    data: {
      eventType: 'email.invitation',
      payload: {
        invitationId: invitation.id,
        email,
        displayName: 'Mail User',
        encryptedToken: encryptTokenForOutbox(
          token,
          tokenEncryptionKey(createTestConfig(databaseUrl)),
        ),
      },
    },
  });

  const worker = new EmailOutboxWorkerService(database, createTestConfig(databaseUrl));
  assert.equal(await worker.processPendingEvents(outbox.id), 1);
  const stored = await client.outboxEvent.findUniqueOrThrow({ where: { id: outbox.id } });
  assert.equal(stored.status, 'sent');

  const mail = await waitForMail(email);
  assert.match(mail, /Приглашение в Pay Tracker|Pay Tracker/);
  assert.match(mail, /accept-invitation/);
});

maybeTest(
  'email outbox worker skips sending when the invitation token was rotated or revoked',
  async () => {
    const suffix = randomUUID();
    const email = `stale-${suffix}@example.test`;
    const invitation = await client.invitation.create({
      data: {
        email,
        tokenHash: hashOpaqueToken(generateOpaqueToken()),
        status: InvitationStatus.revoked,
        expiresAt: new Date(Date.now() + 60_000),
        createdByUserId: (
          await client.user.findFirstOrThrow({ where: { email: { contains: 'mail-' } } })
        ).id,
      },
    });
    const outbox = await client.outboxEvent.create({
      data: {
        eventType: 'email.invitation',
        payload: {
          invitationId: invitation.id,
          email,
          displayName: null,
          encryptedToken: encryptTokenForOutbox(
            generateOpaqueToken(),
            tokenEncryptionKey(createTestConfig(databaseUrl)),
          ),
        },
      },
    });

    const worker = new EmailOutboxWorkerService(database, createTestConfig(databaseUrl));
    assert.equal(await worker.processPendingEvents(outbox.id), 1);
    const stored = await client.outboxEvent.findUniqueOrThrow({ where: { id: outbox.id } });
    assert.equal(stored.status, 'sent');
    assert.equal(stored.lastError, 'skipped: token is no longer valid');
  },
);
