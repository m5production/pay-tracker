import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { rateLimited, unauthenticated } from '../common/http/api-errors.js';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';
import { DatabaseService } from '../database/database.service.js';
import { UnitOfWorkService } from '../database/unit-of-work.service.js';
import {
  AuditActorType,
  AuditObjectType,
  InvitationStatus,
  type Session,
  type User,
  UserStatus,
} from '../generated/prisma/client.js';
import { hashPassword, verifyPassword } from '../security/password-hash.js';
import { encryptTokenForOutbox, tokenEncryptionKey } from '../security/token-encryption.js';
import { type AuthContext, SESSION_IDLE_TIMEOUT_MS } from './auth-context.js';
import { generateOpaqueToken, hashOpaqueToken } from './token.js';
import { serializeUser } from './user-serializer.js';

const LOGIN_LOCKOUT_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_LOCKOUT_FAILURES = 5;
const PASSWORD_RESET_TOKEN_TTL_MS = 60 * 60 * 1000;
const EMPTY_UUID = '00000000-0000-0000-0000-000000000000';

export const loginSchema = z.object({
  email: z.email().max(320),
  password: z.string().min(1).max(256),
});
export const passwordResetRequestSchema = z.object({ email: z.email().max(320) });
export const passwordResetConfirmSchema = z.object({
  token: z.string().min(16).max(512),
  newPassword: z.string().min(8).max(256),
});
export const passwordChangeSchema = z.object({
  currentPassword: z.string().min(1).max(256),
  newPassword: z.string().min(8).max(256),
});
export const invitationAcceptSchema = z.object({
  token: z.string().min(16).max(512),
  displayName: z.string().trim().min(1).max(100),
  password: z.string().min(8).max(256),
});

export interface RequestMetadata {
  ipAddress?: string;
  userAgent?: string;
}

interface IssuedSession {
  session: Session;
  sessionToken: string;
  user: User;
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function metadataForAudit(
  metadata: RequestMetadata,
): Pick<RequestMetadata, 'ipAddress' | 'userAgent'> {
  const result: Pick<RequestMetadata, 'ipAddress' | 'userAgent'> = {};
  if (metadata.ipAddress) result.ipAddress = metadata.ipAddress;
  if (metadata.userAgent) result.userAgent = metadata.userAgent;
  return result;
}

function auditTargetForUser(userId: string | null | undefined, fallbackId: string): string {
  return userId ?? fallbackId ?? EMPTY_UUID;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly database: DatabaseService,
    private readonly unitOfWork: UnitOfWorkService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async login(
    input: z.output<typeof loginSchema>,
    metadata: RequestMetadata,
  ): Promise<IssuedSession> {
    const email = normalizeEmail(input.email);
    const now = new Date();

    // Cheap pre-check skips the expensive password hash verification while the
    // lockout is active. The authoritative decision is repeated inside the
    // serialized transaction below.
    const existingLockout = await this.database.getClient().loginLockout.findUnique({
      where: { email },
    });
    if (existingLockout?.lockedUntil && existingLockout.lockedUntil > now) {
      rateLimited('Login is temporarily blocked for this email');
    }

    const user = await this.database.getClient().user.findFirst({
      where: { email: { equals: email, mode: 'insensitive' } },
    });
    const passwordMatches =
      user?.status === UserStatus.active &&
      user.deletedAt === null &&
      user.passwordHash !== null &&
      (await verifyPassword(input.password, user.passwordHash));

    const sessionToken = generateOpaqueToken();
    const expiresAt = new Date(now.getTime() + SESSION_IDLE_TIMEOUT_MS);

    type LoginOutcome =
      | { kind: 'locked' }
      | { kind: 'failed' }
      | { kind: 'success'; session: IssuedSession['session']; user: IssuedSession['user'] };

    const outcome = await this.unitOfWork.execute(
      async ({ tx, recordAudit }): Promise<LoginOutcome> => {
        // Serialize concurrent lockout decisions for this email so parallel
        // attempts cannot bypass the failure counter.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${email}))`;
        const lockout = await tx.loginLockout.findUnique({ where: { email } });
        if (lockout?.lockedUntil && lockout.lockedUntil > now) {
          return { kind: 'locked' };
        }

        if (!user || !passwordMatches) {
          const failureCount = (lockout?.failureCount ?? 0) + 1;
          const locking = failureCount >= LOGIN_LOCKOUT_FAILURES;
          const lockedUntil = locking ? new Date(now.getTime() + LOGIN_LOCKOUT_WINDOW_MS) : null;
          await tx.loginLockout.upsert({
            where: { email },
            create: { email, failureCount: locking ? 0 : failureCount, lockedUntil },
            update: { failureCount: locking ? 0 : failureCount, lockedUntil },
          });
          const attempt = await tx.loginAttempt.create({
            data: {
              email,
              userId: user?.id ?? null,
              succeeded: false,
              ...metadataForAudit(metadata),
            },
          });
          await recordAudit({
            actorType: AuditActorType.system,
            actorUserId: user?.id ?? null,
            eventType: 'auth.login_failed',
            objectType: user ? AuditObjectType.user : AuditObjectType.session,
            objectId: auditTargetForUser(user?.id ?? null, attempt.id),
            after: { email, succeeded: false },
            ...metadataForAudit(metadata),
          });
          if (locking) {
            await recordAudit({
              actorType: AuditActorType.system,
              actorUserId: user?.id ?? null,
              eventType: 'auth.login_locked',
              objectType: user ? AuditObjectType.user : AuditObjectType.session,
              objectId: auditTargetForUser(user?.id ?? null, attempt.id),
              after: { email, lockedForMinutes: 15 },
              ...metadataForAudit(metadata),
            });
          }
          return { kind: 'failed' };
        }

        if (lockout) {
          await tx.loginLockout.delete({ where: { email } });
        }
        const session = await tx.session.create({
          data: {
            tokenHash: hashOpaqueToken(sessionToken),
            userId: user.id,
            expiresAt,
            ...metadataForAudit(metadata),
          },
        });
        await tx.loginAttempt.create({
          data: {
            email,
            userId: user.id,
            succeeded: true,
            ...metadataForAudit(metadata),
          },
        });
        await recordAudit({
          actorType: AuditActorType.user,
          actorUserId: user.id,
          eventType: 'auth.login_succeeded',
          objectType: AuditObjectType.session,
          objectId: session.id,
          after: { email: user.email },
          ...metadataForAudit(metadata),
        });

        return { kind: 'success', session, user };
      },
    );

    if (outcome.kind === 'locked') {
      rateLimited('Login is temporarily blocked for this email');
    }
    if (outcome.kind === 'failed') {
      unauthenticated();
    }

    return { session: outcome.session, sessionToken, user: outcome.user };
  }

  async logout(auth: AuthContext, metadata: RequestMetadata): Promise<void> {
    await this.unitOfWork.execute(async ({ tx, recordAudit }) => {
      const revoked = await tx.session.updateMany({
        where: { id: auth.session.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });

      if (revoked.count === 1) {
        await recordAudit({
          actorType: AuditActorType.user,
          actorUserId: auth.user.id,
          eventType: 'auth.logout',
          objectType: AuditObjectType.session,
          objectId: auth.session.id,
          before: { revokedAt: null },
          after: { revoked: true },
          ...metadataForAudit(metadata),
        });
      }
    });
  }

  getSessionResponse(auth: AuthContext) {
    return {
      user: serializeUser(auth.user),
      csrfToken: auth.csrfToken,
      expiresAt: auth.session.expiresAt,
    };
  }

  sessionResponse(issued: IssuedSession, csrfToken: string) {
    return {
      user: serializeUser(issued.user),
      csrfToken,
      expiresAt: issued.session.expiresAt,
    };
  }

  async requestPasswordReset(
    input: z.output<typeof passwordResetRequestSchema>,
    metadata: RequestMetadata,
  ): Promise<void> {
    const email = normalizeEmail(input.email);
    const user = await this.database.getClient().user.findFirst({
      where: { email: { equals: email, mode: 'insensitive' } },
    });

    if (!user || user.status !== UserStatus.active || user.deletedAt !== null) {
      await this.unitOfWork.execute(async ({ recordAudit }) => {
        await recordAudit({
          actorType: AuditActorType.system,
          eventType: 'auth.password_reset_requested',
          objectType: AuditObjectType.user,
          objectId: auditTargetForUser(user?.id, EMPTY_UUID),
          after: { email, outcome: 'ignored' },
          ...metadataForAudit(metadata),
        });
      });
      return;
    }

    const token = generateOpaqueToken();
    const expiresAt = new Date(Date.now() + PASSWORD_RESET_TOKEN_TTL_MS);

    await this.unitOfWork.execute(async ({ tx, recordAudit, enqueueOutbox }) => {
      await tx.passwordResetToken.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      const resetToken = await tx.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash: hashOpaqueToken(token),
          expiresAt,
        },
      });
      await enqueueOutbox({
        eventType: 'email.password_reset',
        payload: {
          email: user.email,
          displayName: user.displayName,
          encryptedToken: encryptTokenForOutbox(token, tokenEncryptionKey(this.config)),
          passwordResetTokenId: resetToken.id,
        },
        createdByUserId: user.id,
      });
      await recordAudit({
        actorType: AuditActorType.user,
        actorUserId: user.id,
        eventType: 'auth.password_reset_requested',
        objectType: AuditObjectType.user,
        objectId: user.id,
        after: { email: user.email, outcome: 'sent' },
        ...metadataForAudit(metadata),
      });
    });
  }

  async confirmPasswordReset(
    input: z.output<typeof passwordResetConfirmSchema>,
    metadata: RequestMetadata,
  ): Promise<void> {
    const tokenHash = hashOpaqueToken(input.token);
    const passwordHash = await hashPassword(input.newPassword);
    const now = new Date();

    const changed = await this.unitOfWork.execute(async ({ tx, recordAudit }) => {
      const existing = await tx.passwordResetToken.findUnique({
        where: { tokenHash },
        include: { user: true },
      });

      if (
        !existing ||
        existing.usedAt !== null ||
        existing.expiresAt <= now ||
        existing.user.status !== UserStatus.active ||
        existing.user.deletedAt !== null
      ) {
        return null;
      }

      const claimed = await tx.passwordResetToken.updateMany({
        where: { id: existing.id, usedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      });

      if (claimed.count !== 1) {
        return null;
      }

      await tx.user.update({
        where: { id: existing.userId },
        data: { passwordHash },
      });
      await tx.session.updateMany({
        where: { userId: existing.userId, revokedAt: null },
        data: { revokedAt: now },
      });
      await recordAudit({
        actorType: AuditActorType.user,
        actorUserId: existing.userId,
        eventType: 'auth.password_reset_completed',
        objectType: AuditObjectType.user,
        objectId: existing.userId,
        after: { passwordChanged: true, sessionsRevoked: true },
        ...metadataForAudit(metadata),
      });

      return existing.userId;
    });

    if (!changed) {
      throw new BadRequestException({
        code: 'password_reset_token_invalid',
        message: 'Invalid or expired password reset token',
      });
    }
  }

  async changePassword(
    auth: AuthContext,
    input: z.output<typeof passwordChangeSchema>,
    metadata: RequestMetadata,
  ): Promise<{ sessionToken: string; expiresAt: Date }> {
    if (
      !auth.user.passwordHash ||
      !(await verifyPassword(input.currentPassword, auth.user.passwordHash))
    ) {
      unauthenticated();
    }

    const passwordHash = await hashPassword(input.newPassword);
    const now = new Date();
    const sessionToken = generateOpaqueToken();
    const expiresAt = new Date(now.getTime() + SESSION_IDLE_TIMEOUT_MS);

    await this.unitOfWork.execute(async ({ tx, recordAudit }) => {
      await tx.user.update({ where: { id: auth.user.id }, data: { passwordHash } });
      await tx.session.updateMany({
        where: { userId: auth.user.id, revokedAt: null, id: { not: auth.session.id } },
        data: { revokedAt: now },
      });
      await tx.session.update({
        where: { id: auth.session.id },
        data: { tokenHash: hashOpaqueToken(sessionToken), expiresAt, lastSeenAt: now },
      });
      await recordAudit({
        actorType: AuditActorType.user,
        actorUserId: auth.user.id,
        eventType: 'auth.password_changed',
        objectType: AuditObjectType.user,
        objectId: auth.user.id,
        after: { passwordChanged: true, otherSessionsRevoked: true, currentSessionRotated: true },
        ...metadataForAudit(metadata),
      });
    });

    return { sessionToken, expiresAt };
  }

  async acceptInvitation(
    input: z.output<typeof invitationAcceptSchema>,
    metadata: RequestMetadata,
  ): Promise<IssuedSession> {
    const tokenHash = hashOpaqueToken(input.token);
    const passwordHash = await hashPassword(input.password);
    const now = new Date();
    const sessionToken = generateOpaqueToken();

    const issued = await this.unitOfWork.execute(async ({ tx, recordAudit }) => {
      const invitation = await tx.invitation.findUnique({ where: { tokenHash } });

      if (
        !invitation ||
        invitation.status !== InvitationStatus.active ||
        invitation.expiresAt <= now
      ) {
        return null;
      }

      const user = await tx.user.findFirst({
        where: { email: { equals: invitation.email, mode: 'insensitive' } },
      });

      if (!user || user.status !== UserStatus.invited || user.deletedAt !== null) {
        return null;
      }

      const claimed = await tx.invitation.updateMany({
        where: { id: invitation.id, status: InvitationStatus.active, expiresAt: { gt: now } },
        data: { status: InvitationStatus.used, usedAt: now },
      });

      if (claimed.count !== 1) {
        return null;
      }

      const activatedUser = await tx.user.update({
        where: { id: user.id },
        data: {
          displayName: input.displayName,
          passwordHash,
          status: UserStatus.active,
        },
      });
      const session = await tx.session.create({
        data: {
          tokenHash: hashOpaqueToken(sessionToken),
          userId: activatedUser.id,
          expiresAt: new Date(now.getTime() + SESSION_IDLE_TIMEOUT_MS),
          ...metadataForAudit(metadata),
        },
      });
      await recordAudit({
        actorType: AuditActorType.user,
        actorUserId: activatedUser.id,
        eventType: 'user.invitation_accepted',
        objectType: AuditObjectType.invitation,
        objectId: invitation.id,
        before: { status: invitation.status },
        after: { status: InvitationStatus.used, userId: activatedUser.id },
        ...metadataForAudit(metadata),
      });

      return { session, sessionToken, user: activatedUser };
    });

    if (!issued) {
      throw new BadRequestException({
        code: 'invitation_token_invalid',
        message: 'Invalid or expired invitation token',
      });
    }

    return issued;
  }
}
