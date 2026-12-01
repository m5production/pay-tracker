import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { generateOpaqueToken, hashOpaqueToken } from '../auth/token.js';
import { serializeUser } from '../auth/user-serializer.js';
import {
  conflict,
  emailAlreadyUsed,
  lastAdminRequired,
  notFound,
} from '../common/http/api-errors.js';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';
import { UnitOfWorkService } from '../database/unit-of-work.service.js';
import {
  AuditActorType,
  AuditObjectType,
  type Invitation,
  InvitationStatus,
  type User,
  UserRole,
  UserStatus,
} from '../generated/prisma/client.js';
import { encryptTokenForOutbox, tokenEncryptionKey } from '../security/token-encryption.js';

const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const ADMIN_LOCK_KEY = 818_200_02;

export const adminUsersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(UserStatus).optional(),
  role: z.enum(UserRole).optional(),
  query: z.string().trim().min(1).max(200).optional(),
});
export const adminUserProfileUpdateSchema = z
  .object({
    displayName: z.string().trim().min(1).max(100).optional(),
    email: z.email().max(320).optional(),
  })
  .refine((value) => value.displayName !== undefined || value.email !== undefined);
export const userRoleUpdateSchema = z.object({ role: z.enum(UserRole) });
export const invitationsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(InvitationStatus).optional(),
});
export const invitationCreateSchema = z.object({
  email: z.email().max(320),
  displayName: z.string().trim().min(1).max(100).optional(),
});

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function serializeInvitation(invitation: Invitation) {
  const effectiveStatus =
    invitation.status === InvitationStatus.active && invitation.expiresAt <= new Date()
      ? InvitationStatus.expired
      : invitation.status;

  return {
    id: invitation.id,
    email: invitation.email,
    displayName: invitation.displayName,
    status: effectiveStatus,
    createdAt: invitation.createdAt,
    expiresAt: invitation.expiresAt,
    lastSentAt: invitation.lastSentAt,
    usedAt: invitation.usedAt,
    revokedAt: invitation.revokedAt,
  };
}

function invitationSnapshot(invitation: Invitation) {
  return {
    email: invitation.email,
    displayName: invitation.displayName,
    status: invitation.status,
    expiresAt: invitation.expiresAt,
    usedAt: invitation.usedAt,
    revokedAt: invitation.revokedAt,
  };
}

@Injectable()
export class AdminService {
  constructor(
    private readonly unitOfWork: UnitOfWorkService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async listUsers(query: z.output<typeof adminUsersQuerySchema>) {
    return this.unitOfWork.execute(async ({ tx }) => {
      const where = {
        ...(query.status ? { status: query.status } : {}),
        ...(query.role ? { role: query.role } : {}),
        ...(query.query
          ? {
              OR: [
                { email: { contains: query.query, mode: 'insensitive' as const } },
                { displayName: { contains: query.query, mode: 'insensitive' as const } },
              ],
            }
          : {}),
      };
      const [totalItems, items] = await Promise.all([
        tx.user.count({ where }),
        tx.user.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
      ]);

      return {
        items: items.map(serializeUser),
        page: query.page,
        pageSize: query.pageSize,
        totalItems,
      };
    });
  }

  async getUser(userId: string) {
    const user = await this.unitOfWork.execute(async ({ tx }) =>
      tx.user.findUnique({ where: { id: userId } }),
    );
    if (!user) notFound();
    return serializeUser(user);
  }

  async updateUserProfile(
    actor: User,
    userId: string,
    input: z.output<typeof adminUserProfileUpdateSchema>,
  ) {
    return this.unitOfWork.execute(async ({ tx, recordAudit }) => {
      const before = await tx.user.findUnique({ where: { id: userId } });
      if (!before) notFound();

      const email = input.email ? normalizeEmail(input.email) : undefined;
      if (email) {
        const duplicate = await tx.user.findFirst({
          where: {
            email: { equals: email, mode: 'insensitive' },
            id: { not: userId },
          },
          select: { id: true },
        });
        if (duplicate) emailAlreadyUsed();
      }

      const user = await tx.user.update({
        where: { id: userId },
        data: {
          ...(input.displayName !== undefined ? { displayName: input.displayName } : {}),
          ...(email !== undefined ? { email } : {}),
        },
      });
      await recordAudit({
        actorType: AuditActorType.user,
        actorUserId: actor.id,
        eventType: 'user.profile_changed',
        objectType: AuditObjectType.user,
        objectId: userId,
        before: { displayName: before.displayName, email: before.email },
        after: { displayName: user.displayName, email: user.email },
      });
      return serializeUser(user);
    });
  }

  async updateUserRole(actor: User, userId: string, input: z.output<typeof userRoleUpdateSchema>) {
    return this.unitOfWork.execute(async ({ tx, recordAudit }) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(${ADMIN_LOCK_KEY})::text`;
      const before = await tx.user.findUnique({ where: { id: userId } });
      if (!before) notFound();

      if (
        before.role === UserRole.admin &&
        before.status === UserStatus.active &&
        input.role !== UserRole.admin
      ) {
        const activeAdmins = await tx.user.count({
          where: { role: UserRole.admin, status: UserStatus.active, deletedAt: null },
        });
        if (activeAdmins <= 1) lastAdminRequired('The last active admin cannot be demoted');
      }

      const user = await tx.user.update({ where: { id: userId }, data: { role: input.role } });
      if (before.role !== user.role) {
        await recordAudit({
          actorType: AuditActorType.user,
          actorUserId: actor.id,
          eventType: 'user.role_changed',
          objectType: AuditObjectType.user,
          objectId: userId,
          before: { role: before.role },
          after: { role: user.role },
        });
      }
      return serializeUser(user);
    });
  }

  async deleteUser(actor: User, userId: string): Promise<void> {
    await this.unitOfWork.execute(async ({ tx, recordAudit }) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(${ADMIN_LOCK_KEY})::text`;
      const before = await tx.user.findUnique({ where: { id: userId } });
      if (!before || before.status === UserStatus.deleted) notFound();

      if (before.role === UserRole.admin && before.status === UserStatus.active) {
        const activeAdmins = await tx.user.count({
          where: { role: UserRole.admin, status: UserStatus.active, deletedAt: null },
        });
        if (activeAdmins <= 1) lastAdminRequired('The last active admin cannot be deleted');
      }

      const now = new Date();
      const deleted = await tx.user.updateMany({
        where: { id: userId, deletedAt: null },
        data: {
          status: UserStatus.deleted,
          deletedAt: now,
          deletedByUserId: actor.id,
        },
      });
      if (deleted.count !== 1) conflict();
      await tx.session.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now },
      });
      await recordAudit({
        actorType: AuditActorType.user,
        actorUserId: actor.id,
        eventType: 'user.deleted',
        objectType: AuditObjectType.user,
        objectId: userId,
        before: { status: before.status, deletedAt: before.deletedAt },
        after: { status: UserStatus.deleted, deletedAt: now, deletedByUserId: actor.id },
      });
    });
  }

  async restoreUser(actor: User, userId: string) {
    return this.unitOfWork.execute(async ({ tx, recordAudit }) => {
      const before = await tx.user.findUnique({ where: { id: userId } });
      if (!before || before.status !== UserStatus.deleted) notFound();

      const restoredStatus = before.passwordHash ? UserStatus.active : UserStatus.invited;
      const user = await tx.user.update({
        where: { id: userId },
        data: { status: restoredStatus, deletedAt: null, deletedByUserId: null },
      });
      await recordAudit({
        actorType: AuditActorType.user,
        actorUserId: actor.id,
        eventType: 'user.restored',
        objectType: AuditObjectType.user,
        objectId: userId,
        before: { status: before.status, deletedAt: before.deletedAt },
        after: { status: user.status, deletedAt: null },
      });
      return serializeUser(user);
    });
  }

  async listInvitations(query: z.output<typeof invitationsQuerySchema>) {
    const now = new Date();
    const where = query.status
      ? query.status === InvitationStatus.expired
        ? { status: InvitationStatus.active, expiresAt: { lte: now } }
        : query.status === InvitationStatus.active
          ? { status: InvitationStatus.active, expiresAt: { gt: now } }
          : { status: query.status }
      : {};

    return this.unitOfWork.execute(async ({ tx }) => {
      const [totalItems, items] = await Promise.all([
        tx.invitation.count({ where }),
        tx.invitation.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
      ]);
      return {
        items: items.map(serializeInvitation),
        page: query.page,
        pageSize: query.pageSize,
        totalItems,
      };
    });
  }

  async createInvitation(actor: User, input: z.output<typeof invitationCreateSchema>) {
    const email = normalizeEmail(input.email);
    const token = generateOpaqueToken();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + INVITATION_TTL_MS);

    return this.unitOfWork.execute(async ({ tx, recordAudit, enqueueOutbox }) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(${ADMIN_LOCK_KEY})::text`;
      const existingUser = await tx.user.findFirst({
        where: { email: { equals: email, mode: 'insensitive' } },
      });

      if (
        existingUser &&
        (existingUser.status !== UserStatus.invited || existingUser.deletedAt !== null)
      ) {
        emailAlreadyUsed('A user with this email already exists');
      }

      if (!existingUser) {
        await tx.user.create({
          data: {
            email,
            displayName: input.displayName ?? email,
            status: UserStatus.invited,
          },
        });
      } else if (input.displayName && existingUser.displayName !== input.displayName) {
        await tx.user.update({
          where: { id: existingUser.id },
          data: { displayName: input.displayName },
        });
      }

      const replacedInvitations = await tx.invitation.findMany({
        where: { email: { equals: email, mode: 'insensitive' }, status: InvitationStatus.active },
      });
      await tx.invitation.updateMany({
        where: { email: { equals: email, mode: 'insensitive' }, status: InvitationStatus.active },
        data: { status: InvitationStatus.revoked, revokedAt: now },
      });
      for (const replacedInvitation of replacedInvitations) {
        await recordAudit({
          actorType: AuditActorType.user,
          actorUserId: actor.id,
          eventType: 'user.invitation_revoked',
          objectType: AuditObjectType.invitation,
          objectId: replacedInvitation.id,
          before: invitationSnapshot(replacedInvitation),
          after: {
            ...invitationSnapshot(replacedInvitation),
            status: InvitationStatus.revoked,
            revokedAt: now,
            reason: 'replaced_by_new_invitation',
          },
        });
      }
      const invitation = await tx.invitation.create({
        data: {
          email,
          displayName: input.displayName ?? null,
          tokenHash: hashOpaqueToken(token),
          expiresAt,
          lastSentAt: now,
          createdByUserId: actor.id,
        },
      });
      await enqueueOutbox({
        eventType: 'email.invitation',
        payload: {
          invitationId: invitation.id,
          email,
          displayName: input.displayName ?? null,
          encryptedToken: encryptTokenForOutbox(token, tokenEncryptionKey(this.config)),
        },
        createdByUserId: actor.id,
      });
      await recordAudit({
        actorType: AuditActorType.user,
        actorUserId: actor.id,
        eventType: 'user.invitation_sent',
        objectType: AuditObjectType.invitation,
        objectId: invitation.id,
        after: { email, displayName: input.displayName ?? null, expiresAt },
      });
      return serializeInvitation(invitation);
    });
  }

  async resendInvitation(actor: User, invitationId: string) {
    const token = generateOpaqueToken();
    const now = new Date();

    return this.unitOfWork.execute(async ({ tx, recordAudit, enqueueOutbox }) => {
      const before = await tx.invitation.findUnique({ where: { id: invitationId } });
      if (!before) notFound();
      if (before.status !== InvitationStatus.active || before.expiresAt <= now) {
        conflict('Only an active unused invitation can be resent');
      }

      const updated = await tx.invitation.updateMany({
        where: { id: invitationId, status: InvitationStatus.active, expiresAt: { gt: now } },
        data: { tokenHash: hashOpaqueToken(token), lastSentAt: now },
      });
      if (updated.count !== 1) conflict();
      const invitation = await tx.invitation.findUniqueOrThrow({ where: { id: invitationId } });
      await enqueueOutbox({
        eventType: 'email.invitation',
        payload: {
          invitationId,
          email: invitation.email,
          displayName: invitation.displayName,
          encryptedToken: encryptTokenForOutbox(token, tokenEncryptionKey(this.config)),
        },
        createdByUserId: actor.id,
      });
      await recordAudit({
        actorType: AuditActorType.user,
        actorUserId: actor.id,
        eventType: 'user.invitation_resent',
        objectType: AuditObjectType.invitation,
        objectId: invitationId,
        before: invitationSnapshot(before),
        after: { ...invitationSnapshot(invitation), tokenRotated: true },
      });
      return serializeInvitation(invitation);
    });
  }

  async revokeInvitation(actor: User, invitationId: string) {
    const now = new Date();

    return this.unitOfWork.execute(async ({ tx, recordAudit }) => {
      const before = await tx.invitation.findUnique({ where: { id: invitationId } });
      if (!before) notFound();
      if (before.status !== InvitationStatus.active || before.expiresAt <= now) {
        conflict('Only an active unused invitation can be revoked');
      }

      const updated = await tx.invitation.updateMany({
        where: { id: invitationId, status: InvitationStatus.active },
        data: { status: InvitationStatus.revoked, revokedAt: now },
      });
      if (updated.count !== 1) conflict();
      const invitation = await tx.invitation.findUniqueOrThrow({ where: { id: invitationId } });
      await recordAudit({
        actorType: AuditActorType.user,
        actorUserId: actor.id,
        eventType: 'user.invitation_revoked',
        objectType: AuditObjectType.invitation,
        objectId: invitationId,
        before: invitationSnapshot(before),
        after: invitationSnapshot(invitation),
      });
      return serializeInvitation(invitation);
    });
  }
}
