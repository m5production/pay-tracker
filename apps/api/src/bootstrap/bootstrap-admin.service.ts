import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { UnitOfWorkService } from '../database/unit-of-work.service.js';
import {
  AuditActorType,
  AuditObjectType,
  UserRole,
  UserStatus,
} from '../generated/prisma/client.js';
import { hashPassword } from '../security/password-hash.js';

const BOOTSTRAP_ADMIN_LOCK_KEY = 818_200_01;

const bootstrapAdminConfigSchema = z.object({
  BOOTSTRAP_ADMIN_EMAIL: z.email().max(320),
  BOOTSTRAP_ADMIN_DISPLAY_NAME: z.string().trim().min(1).max(200),
  BOOTSTRAP_ADMIN_PASSWORD: z.string().min(8).max(256),
});

export type BootstrapAdminConfig = z.infer<typeof bootstrapAdminConfigSchema>;
export type BootstrapAdminResult = 'created' | 'already_exists';

export function loadBootstrapAdminConfig(
  env: NodeJS.ProcessEnv = process.env,
): BootstrapAdminConfig {
  const result = bootstrapAdminConfigSchema.safeParse(env);

  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join('.') || 'environment'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid bootstrap admin configuration: ${details}`);
  }

  return result.data;
}

@Injectable()
export class BootstrapAdminService {
  constructor(private readonly unitOfWork: UnitOfWorkService) {}

  async run(input: BootstrapAdminConfig): Promise<BootstrapAdminResult> {
    const email = input.BOOTSTRAP_ADMIN_EMAIL.trim().toLowerCase();
    const passwordHash = await hashPassword(input.BOOTSTRAP_ADMIN_PASSWORD);

    return this.unitOfWork.execute(async ({ tx, recordAudit }) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(${BOOTSTRAP_ADMIN_LOCK_KEY})::text`;

      const existingActiveAdmin = await tx.user.findFirst({
        where: {
          role: UserRole.admin,
          status: UserStatus.active,
          deletedAt: null,
        },
        select: { id: true },
      });

      if (existingActiveAdmin) {
        return 'already_exists';
      }

      const existingUser = await tx.user.findFirst({
        where: {
          email: {
            equals: email,
            mode: 'insensitive',
          },
        },
        select: { id: true },
      });

      if (existingUser) {
        throw new Error('Bootstrap admin email is already used by another user');
      }

      const user = await tx.user.create({
        data: {
          email,
          displayName: input.BOOTSTRAP_ADMIN_DISPLAY_NAME,
          passwordHash,
          role: UserRole.admin,
          status: UserStatus.active,
        },
      });

      await recordAudit({
        actorType: AuditActorType.system,
        eventType: 'user.bootstrap_created',
        objectType: AuditObjectType.user,
        objectId: user.id,
        after: {
          email: user.email,
          displayName: user.displayName,
          role: user.role,
          status: user.status,
        },
      });

      return 'created';
    });
  }
}
