import { Controller, Get, Patch, Query, Req, UseGuards } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth-context.js';
import { CsrfGuard } from '../auth/csrf.guard.js';
import { SessionAuthGuard } from '../auth/session-auth.guard.js';
import { serializeUser } from '../auth/user-serializer.js';
import { forbidden } from '../common/http/api-errors.js';
import { parseInput } from '../common/validation/parse-input.js';
import { UnitOfWorkService } from '../database/unit-of-work.service.js';
import {
  AuditActorType,
  AuditObjectType,
  UserRole,
  UserStatus,
} from '../generated/prisma/client.js';

const updateMyProfileSchema = z.object({
  displayName: z.string().trim().min(1).max(100),
});

type AuthenticatedRequest = FastifyRequest & { auth: AuthContext };

@Controller('users')
export class UsersController {
  constructor(private readonly unitOfWork: UnitOfWorkService) {}

  @Patch('me/profile')
  @UseGuards(SessionAuthGuard, CsrfGuard)
  async updateMyProfile(@Req() request: AuthenticatedRequest) {
    const input = parseInput(updateMyProfileSchema, request.body);

    return this.unitOfWork.execute(async ({ tx, recordAudit }) => {
      const before = request.auth.user;
      const user = await tx.user.update({
        where: { id: before.id },
        data: { displayName: input.displayName },
      });
      await recordAudit({
        actorType: AuditActorType.user,
        actorUserId: before.id,
        eventType: 'user.profile_changed',
        objectType: AuditObjectType.user,
        objectId: before.id,
        before: { displayName: before.displayName },
        after: { displayName: user.displayName },
      });
      return serializeUser(user);
    });
  }

  @Get('directory')
  @UseGuards(SessionAuthGuard)
  async listUserDirectory(@Req() request: AuthenticatedRequest, @Query('query') query?: string) {
    const role = request.auth.user.role;
    if (role !== UserRole.admin && role !== UserRole.moderator) {
      forbidden();
    }
    const fragment = typeof query === 'string' && query.trim().length > 0 ? query.trim() : null;
    const users = await this.unitOfWork.execute(async ({ tx }) =>
      tx.user.findMany({
        where: {
          status: UserStatus.active,
          deletedAt: null,
          ...(fragment
            ? {
                OR: [
                  { displayName: { contains: fragment, mode: 'insensitive' as const } },
                  { email: { contains: fragment, mode: 'insensitive' as const } },
                ],
              }
            : {}),
        },
        orderBy: { displayName: 'asc' },
        take: 20,
        select: { id: true, displayName: true, email: true },
      }),
    );
    return { items: users };
  }
}
