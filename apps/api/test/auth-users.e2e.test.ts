import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createApiApp } from '../src/app.js';
import { generateOpaqueToken, hashOpaqueToken } from '../src/auth/token.js';
import { DatabaseService } from '../src/database/database.service.js';
import { type PrismaClient, UserRole, UserStatus } from '../src/generated/prisma/client.js';
import { hashPassword } from '../src/security/password-hash.js';
import { decryptTokenFromOutbox, tokenEncryptionKey } from '../src/security/token-encryption.js';
import { createTestConfig } from './test-config.js';

const databaseUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
const maybeTest = databaseUrl ? test : test.skip;

let app: NestFastifyApplication;
let database: DatabaseService;
let client: PrismaClient;
let originalDatabaseUrl: string | undefined;

function cookieValue(setCookieHeader: string | string[] | undefined): string {
  assert.ok(setCookieHeader);
  const header = Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader;
  assert.ok(header);
  const cookie = header.split(';')[0];
  assert.ok(cookie);
  return cookie;
}

function payloadToken(payload: unknown): string {
  assert.ok(payload && typeof payload === 'object');
  const record = payload as { token?: unknown; encryptedToken?: unknown };
  if (typeof record.encryptedToken === 'string') {
    return decryptTokenFromOutbox(
      record.encryptedToken,
      tokenEncryptionKey(createTestConfig(databaseUrl)),
    );
  }
  if (typeof record.token !== 'string') throw new Error('token is missing');
  return record.token;
}

async function login(email: string, password: string) {
  return app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email, password },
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
  if (originalDatabaseUrl === undefined) {
    delete process.env.DATABASE_URL;
  } else {
    process.env.DATABASE_URL = originalDatabaseUrl;
  }
});

maybeTest('admin invitation, session, CSRF, resend and logout flow works end to end', async () => {
  const suffix = randomUUID();
  const adminEmail = `admin-${suffix}@example.test`;
  const inviteEmail = `invite-${suffix}@example.test`;
  const adminPassword = `admin-password-${suffix}`;
  const userPassword = `user-password-${suffix}`;
  const passwordHash = await hashPassword(adminPassword);
  await client.user.create({
    data: {
      email: adminEmail,
      displayName: 'Admin',
      passwordHash,
      role: UserRole.admin,
      status: UserStatus.active,
    },
  });

  const loginResponse = await login(adminEmail, adminPassword);
  assert.equal(loginResponse.statusCode, 200);
  const adminCookie = cookieValue(loginResponse.headers['set-cookie']);
  const rawSetCookie = loginResponse.headers['set-cookie'];
  const cookieHeader = Array.isArray(rawSetCookie) ? rawSetCookie[0] : rawSetCookie;
  assert.equal(typeof cookieHeader, 'string');
  if (typeof cookieHeader !== 'string') throw new Error('set-cookie is missing');
  assert.match(cookieHeader, /HttpOnly/);
  assert.match(cookieHeader, /Secure/);
  assert.match(cookieHeader, /SameSite=Lax/);
  const adminSession = loginResponse.json();
  assert.equal(adminSession.user.role, 'admin');
  assert.equal(typeof adminSession.csrfToken, 'string');

  const sessionResponse = await app.inject({
    method: 'GET',
    url: '/api/v1/auth/session',
    headers: { cookie: adminCookie },
  });
  assert.equal(sessionResponse.statusCode, 200);
  assert.equal(sessionResponse.json().user.email, adminEmail);

  const withoutCsrf = await app.inject({
    method: 'POST',
    url: '/api/v1/admin/invitations',
    headers: { cookie: adminCookie },
    payload: { email: inviteEmail, displayName: 'Invited User' },
  });
  assert.equal(withoutCsrf.statusCode, 403);
  assert.equal(withoutCsrf.json().code, 'csrf_token_invalid');

  const invitationResponse = await app.inject({
    method: 'POST',
    url: '/api/v1/admin/invitations',
    headers: { cookie: adminCookie, 'x-csrf-token': adminSession.csrfToken },
    payload: { email: inviteEmail, displayName: 'Invited User' },
  });
  assert.equal(invitationResponse.statusCode, 201);
  const invitation = invitationResponse.json();
  assert.equal(invitation.status, 'active');

  const firstOutbox = await client.outboxEvent.findFirstOrThrow({
    where: { eventType: 'email.invitation' },
    orderBy: { createdAt: 'desc' },
  });
  const firstToken = payloadToken(firstOutbox.payload);
  assert.equal(JSON.stringify(firstOutbox.payload).includes(firstToken), false);

  const resendResponse = await app.inject({
    method: 'POST',
    url: `/api/v1/admin/invitations/${invitation.id}/resend`,
    headers: { cookie: adminCookie, 'x-csrf-token': adminSession.csrfToken },
  });
  assert.equal(resendResponse.statusCode, 200);
  const secondOutbox = await client.outboxEvent.findFirstOrThrow({
    where: { eventType: 'email.invitation' },
    orderBy: { createdAt: 'desc' },
  });
  const secondToken = payloadToken(secondOutbox.payload);
  assert.notEqual(firstToken, secondToken);

  const oldAccept = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/invitations/accept',
    payload: { token: firstToken, displayName: 'Invited User', password: userPassword },
  });
  assert.equal(oldAccept.statusCode, 400);
  assert.equal(oldAccept.json().code, 'invitation_token_invalid');

  const acceptResponse = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/invitations/accept',
    payload: { token: secondToken, displayName: 'Invited User', password: userPassword },
  });
  assert.equal(acceptResponse.statusCode, 200);
  const userCookie = cookieValue(acceptResponse.headers['set-cookie']);
  const userSession = acceptResponse.json();
  assert.equal(userSession.user.status, 'active');

  const logoutWithoutCsrf = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/logout',
    headers: { cookie: userCookie },
  });
  assert.equal(logoutWithoutCsrf.statusCode, 403);

  const logoutResponse = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/logout',
    headers: { cookie: userCookie, 'x-csrf-token': userSession.csrfToken },
  });
  assert.equal(logoutResponse.statusCode, 204);

  const loggedOutSession = await app.inject({
    method: 'GET',
    url: '/api/v1/auth/session',
    headers: { cookie: userCookie },
  });
  assert.equal(loggedOutSession.statusCode, 401);

  const adminAudit = await app.inject({
    method: 'GET',
    url: '/api/v1/audit/events?eventType=user.invitation_sent',
    headers: { cookie: adminCookie },
  });
  assert.equal(adminAudit.statusCode, 200);
  assert.ok(adminAudit.json().totalItems > 0);

  const userRelogin = await login(inviteEmail, userPassword);
  assert.equal(userRelogin.statusCode, 200);
  const userAudit = await app.inject({
    method: 'GET',
    url: '/api/v1/audit/events',
    headers: { cookie: cookieValue(userRelogin.headers['set-cookie']) },
  });
  assert.equal(userAudit.statusCode, 403);

  const auditRows = await client.auditEvent.findMany({
    where: {
      eventType: {
        in: [
          'auth.login_succeeded',
          'user.invitation_sent',
          'user.invitation_resent',
          'user.invitation_accepted',
          'auth.logout',
        ],
      },
    },
    orderBy: { occurredAt: 'desc' },
    take: 20,
  });
  const serializedAudit = JSON.stringify(auditRows);
  assert.equal(serializedAudit.includes(firstToken), false);
  assert.equal(serializedAudit.includes(secondToken), false);
  assert.equal(serializedAudit.includes(userPassword), false);
  assert.equal(serializedAudit.includes(passwordHash), false);
});

maybeTest('password reset invalidates active sessions and old password', async () => {
  const suffix = randomUUID();
  const email = `reset-${suffix}@example.test`;
  const oldPassword = `old-password-${suffix}`;
  const newPassword = `new-password-${suffix}`;
  await client.user.create({
    data: {
      email,
      displayName: 'Reset User',
      passwordHash: await hashPassword(oldPassword),
      status: UserStatus.active,
    },
  });

  const loginResponse = await login(email, oldPassword);
  assert.equal(loginResponse.statusCode, 200);
  const cookie = cookieValue(loginResponse.headers['set-cookie']);

  const ignored = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/password-reset/request',
    payload: { email: `missing-${suffix}@example.test` },
  });
  assert.equal(ignored.statusCode, 202);

  const requestResponse = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/password-reset/request',
    payload: { email },
  });
  assert.equal(requestResponse.statusCode, 202);
  const outbox = await client.outboxEvent.findFirstOrThrow({
    where: { eventType: 'email.password_reset' },
    orderBy: { createdAt: 'desc' },
  });
  const token = payloadToken(outbox.payload);

  const confirmResponse = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/password-reset/confirm',
    payload: { token, newPassword },
  });
  assert.equal(confirmResponse.statusCode, 204);

  const reusedToken = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/password-reset/confirm',
    payload: { token, newPassword: `reused-password-${suffix}` },
  });
  assert.equal(reusedToken.statusCode, 400);
  assert.equal(reusedToken.json().code, 'password_reset_token_invalid');

  const oldSession = await app.inject({
    method: 'GET',
    url: '/api/v1/auth/session',
    headers: { cookie },
  });
  assert.equal(oldSession.statusCode, 401);
  assert.equal((await login(email, oldPassword)).statusCode, 401);
  const relogin = await login(email, newPassword);
  assert.equal(relogin.statusCode, 200);

  const changedPassword = `changed-password-${suffix}`;
  const sessionCookie = cookieValue(relogin.headers['set-cookie']);
  const csrf = relogin.json().csrfToken;
  const wrongCurrent = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/password/change',
    headers: { cookie: sessionCookie, 'x-csrf-token': csrf },
    payload: { currentPassword: `wrong-${suffix}`, newPassword: changedPassword },
  });
  assert.equal(wrongCurrent.statusCode, 401);
  const withoutCsrf = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/password/change',
    headers: { cookie: sessionCookie },
    payload: { currentPassword: newPassword, newPassword: changedPassword },
  });
  assert.equal(withoutCsrf.statusCode, 403);
  const changed = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/password/change',
    headers: { cookie: sessionCookie, 'x-csrf-token': csrf },
    payload: { currentPassword: newPassword, newPassword: changedPassword },
  });
  assert.equal(changed.statusCode, 204);
  const rotatedCookie = cookieValue(changed.headers['set-cookie']);
  assert.notEqual(rotatedCookie, sessionCookie);
  const oldCookieSession = await app.inject({
    method: 'GET',
    url: '/api/v1/auth/session',
    headers: { cookie: sessionCookie },
  });
  assert.equal(oldCookieSession.statusCode, 401);
  const rotatedSession = await app.inject({
    method: 'GET',
    url: '/api/v1/auth/session',
    headers: { cookie: rotatedCookie },
  });
  assert.equal(rotatedSession.statusCode, 200);
});

maybeTest('login is locked after five consecutive failures for fifteen minutes', async () => {
  const suffix = randomUUID();
  const email = `lockout-${suffix}@example.test`;
  await client.user.create({
    data: {
      email,
      displayName: 'Lockout User',
      passwordHash: await hashPassword(`correct-${suffix}`),
      status: UserStatus.active,
    },
  });

  for (let index = 0; index < 5; index += 1) {
    assert.equal((await login(email, `wrong-${suffix}`)).statusCode, 401);
  }
  const locked = await login(email, `correct-${suffix}`);
  assert.equal(locked.statusCode, 429);
  assert.equal(locked.json().code, 'rate_limited');
});

maybeTest(
  'admin user management protects last admin and deleted users cannot authenticate',
  async () => {
    const suffix = randomUUID();
    const adminEmail = `root-${suffix}@example.test`;
    const adminPassword = `root-password-${suffix}`;
    const userEmail = `managed-${suffix}@example.test`;
    const userPassword = `managed-password-${suffix}`;
    const admin = await client.user.create({
      data: {
        email: adminEmail,
        displayName: 'Root Admin',
        passwordHash: await hashPassword(adminPassword),
        role: UserRole.admin,
        status: UserStatus.active,
      },
    });
    const managed = await client.user.create({
      data: {
        email: userEmail,
        displayName: 'Managed User',
        passwordHash: await hashPassword(userPassword),
        status: UserStatus.active,
      },
    });

    const loginResponse = await login(adminEmail, adminPassword);
    const cookie = cookieValue(loginResponse.headers['set-cookie']);
    const csrf = loginResponse.json().csrfToken;

    const listResponse = await app.inject({
      method: 'GET',
      url: `/api/v1/admin/users?query=${encodeURIComponent(userEmail)}`,
      headers: { cookie },
    });
    assert.equal(listResponse.statusCode, 200);
    assert.equal(listResponse.json().items[0].id, managed.id);

    const roleResponse = await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/users/${managed.id}/role`,
      headers: { cookie, 'x-csrf-token': csrf },
      payload: { role: 'moderator' },
    });
    assert.equal(roleResponse.statusCode, 200);
    assert.equal(roleResponse.json().role, 'moderator');

    const moderatorLogin = await login(userEmail, userPassword);
    assert.equal(moderatorLogin.statusCode, 200);
    const moderatorAudit = await app.inject({
      method: 'GET',
      url: '/api/v1/audit/events',
      headers: { cookie: cookieValue(moderatorLogin.headers['set-cookie']) },
    });
    assert.equal(moderatorAudit.statusCode, 200);
    assert.ok(
      moderatorAudit
        .json()
        .items.every((item: { objectType: string }) =>
          ['collection', 'stage', 'member', 'contribution', 'receipt', 'note'].includes(
            item.objectType,
          ),
        ),
    );

    const activeAdminCount = await client.user.count({
      where: { role: UserRole.admin, status: UserStatus.active, deletedAt: null },
    });
    if (activeAdminCount === 1) {
      const demoteLastAdmin = await app.inject({
        method: 'PATCH',
        url: `/api/v1/admin/users/${admin.id}/role`,
        headers: { cookie, 'x-csrf-token': csrf },
        payload: { role: 'user' },
      });
      assert.equal(demoteLastAdmin.statusCode, 409);

      const deleteLastAdmin = await app.inject({
        method: 'DELETE',
        url: `/api/v1/admin/users/${admin.id}`,
        headers: { cookie, 'x-csrf-token': csrf },
      });
      assert.equal(deleteLastAdmin.statusCode, 409);
    }

    const deleteUser = await app.inject({
      method: 'DELETE',
      url: `/api/v1/admin/users/${managed.id}`,
      headers: { cookie, 'x-csrf-token': csrf },
    });
    assert.equal(deleteUser.statusCode, 204);
    assert.equal((await login(userEmail, userPassword)).statusCode, 401);

    const resetDeleted = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/password-reset/request',
      payload: { email: userEmail },
    });
    assert.equal(resetDeleted.statusCode, 202);
    const resetOutboxCount = await client.outboxEvent.count({
      where: {
        eventType: 'email.password_reset',
        payload: { path: ['email'], equals: userEmail },
      },
    });
    assert.equal(resetOutboxCount, 0);

    const restoreUser = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/users/${managed.id}/restore`,
      headers: { cookie, 'x-csrf-token': csrf },
    });
    assert.equal(restoreUser.statusCode, 200);
    assert.equal(restoreUser.json().status, 'active');

    const deletedInviteEmail = `deleted-invite-${suffix}@example.test`;
    const deletedInvitee = await client.user.create({
      data: {
        email: deletedInviteEmail,
        displayName: 'Deleted Invitee',
        status: UserStatus.invited,
      },
    });
    const invitationToken = generateOpaqueToken();
    await client.invitation.create({
      data: {
        email: deletedInviteEmail,
        tokenHash: hashOpaqueToken(invitationToken),
        expiresAt: new Date(Date.now() + 60_000),
        createdByUserId: admin.id,
      },
    });
    const deleteInvitee = await app.inject({
      method: 'DELETE',
      url: `/api/v1/admin/users/${deletedInvitee.id}`,
      headers: { cookie, 'x-csrf-token': csrf },
    });
    assert.equal(deleteInvitee.statusCode, 204);
    const acceptDeleted = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/invitations/accept',
      payload: {
        token: invitationToken,
        displayName: 'Deleted Invitee',
        password: `password-${suffix}`,
      },
    });
    assert.equal(acceptDeleted.statusCode, 400);
  },
);

maybeTest('lockout expires after fifteen minutes and the counter restarts', async () => {
  const suffix = randomUUID();
  const email = `lockout-expiry-${suffix}@example.test`;
  await client.user.create({
    data: {
      email,
      displayName: 'Lockout Expiry',
      passwordHash: await hashPassword(`correct-${suffix}`),
      status: UserStatus.active,
    },
  });

  for (let index = 0; index < 5; index += 1) {
    assert.equal((await login(email, `wrong-${suffix}`)).statusCode, 401);
  }
  assert.equal((await login(email, `correct-${suffix}`)).statusCode, 429);
  assert.equal(
    await client.auditEvent.count({
      where: { eventType: 'auth.login_locked', after: { path: ['email'], equals: email } },
    }),
    1,
  );

  // Expire the lock: the failure counter restarted when the lock began, so a
  // single new failure must not relock the account.
  await client.loginLockout.update({
    where: { email },
    data: { lockedUntil: new Date(Date.now() - 1000) },
  });
  assert.equal((await login(email, `wrong-${suffix}`)).statusCode, 401);
  assert.equal((await login(email, `correct-${suffix}`)).statusCode, 200);
  // Successful login clears the counter entirely.
  assert.equal(await client.loginLockout.count({ where: { email } }), 0);
});

maybeTest('parallel failed logins cannot bypass the lockout counter', async () => {
  const suffix = randomUUID();
  const email = `lockout-parallel-${suffix}@example.test`;
  await client.user.create({
    data: {
      email,
      displayName: 'Lockout Parallel',
      passwordHash: await hashPassword(`correct-${suffix}`),
      status: UserStatus.active,
    },
  });

  const results = await Promise.all(
    Array.from({ length: 10 }, () => login(email, `wrong-${suffix}`)),
  );
  for (const result of results) {
    assert.ok([401, 429].includes(result.statusCode), `unexpected ${result.statusCode}`);
  }
  const lockout = await client.loginLockout.findUniqueOrThrow({ where: { email } });
  assert.ok(lockout.lockedUntil && lockout.lockedUntil > new Date());
  assert.equal(
    await client.auditEvent.count({
      where: { eventType: 'auth.login_locked', after: { path: ['email'], equals: email } },
    }),
    1,
  );
  assert.equal((await login(email, `correct-${suffix}`)).statusCode, 429);
});
