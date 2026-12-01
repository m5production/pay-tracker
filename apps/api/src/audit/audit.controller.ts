import { Controller, Get, Param, Query, Req, UseGuards } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth-context.js';
import { SessionAuthGuard } from '../auth/session-auth.guard.js';
import { forbidden } from '../common/http/api-errors.js';
import { parseInput } from '../common/validation/parse-input.js';
import { UnitOfWorkService } from '../database/unit-of-work.service.js';
import { AuditObjectType, UserRole } from '../generated/prisma/client.js';

const auditQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
  actorUserId: z.uuid().optional(),
  eventType: z.string().min(1).max(100).optional(),
  collectionId: z.uuid().optional(),
});

const moderatorObjectTypes = [
  AuditObjectType.collection,
  AuditObjectType.stage,
  AuditObjectType.member,
  AuditObjectType.contribution,
  AuditObjectType.receipt,
  AuditObjectType.note,
];

type AuthenticatedRequest = FastifyRequest & { auth: AuthContext };

@Controller('audit')
@UseGuards(SessionAuthGuard)
export class AuditController {
  constructor(private readonly unitOfWork: UnitOfWorkService) {}

  @Get('events')
  async listEvents(@Req() request: AuthenticatedRequest, @Query() queryInput: unknown) {
    if (request.auth.user.role === UserRole.user) forbidden();
    const query = parseInput(auditQuerySchema, queryInput);
    const isModeratorOnly = request.auth.user.role === UserRole.moderator;

    return this.unitOfWork.execute(async ({ tx }) => {
      const occurredAt = {
        ...(query.from ? { gte: new Date(query.from) } : {}),
        ...(query.to ? { lte: new Date(query.to) } : {}),
      };
      const where = {
        ...(Object.keys(occurredAt).length > 0 ? { occurredAt } : {}),
        ...(query.actorUserId ? { actorUserId: query.actorUserId } : {}),
        ...(query.eventType ? { eventType: query.eventType } : {}),
        ...(query.collectionId ? { collectionId: query.collectionId } : {}),
        ...(isModeratorOnly ? { objectType: { in: moderatorObjectTypes } } : {}),
      };
      const [totalItems, items] = await Promise.all([
        tx.auditEvent.count({ where }),
        tx.auditEvent.findMany({
          where,
          orderBy: { occurredAt: 'desc' },
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
      ]);

      return {
        items: items.map((event) => ({
          id: event.id,
          occurredAt: event.occurredAt,
          actorType: event.actorType,
          actorUserId: event.actorUserId,
          eventType: event.eventType,
          objectType: event.objectType,
          objectId: event.objectId,
          collectionId: event.collectionId,
          before: event.before,
          after: event.after,
          ipAddress: event.ipAddress,
          userAgent: event.userAgent,
        })),
        page: query.page,
        pageSize: query.pageSize,
        totalItems,
      };
    });
  }
}

@Controller('collections')
@UseGuards(SessionAuthGuard)
export class CollectionAuditController {
  constructor(private readonly unitOfWork: UnitOfWorkService) {}

  @Get(':collectionId/audit/events')
  async listCollectionEvents(
    @Req() request: AuthenticatedRequest,
    @Param('collectionId') collectionId: string,
    @Query() queryInput: unknown,
  ) {
    if (request.auth.user.role === UserRole.user) forbidden();
    const query = parseInput(auditQuerySchema, queryInput);
    const isModeratorOnly = request.auth.user.role === UserRole.moderator;

    return this.unitOfWork.execute(async ({ tx }) => {
      const occurredAt = {
        ...(query.from ? { gte: new Date(query.from) } : {}),
        ...(query.to ? { lte: new Date(query.to) } : {}),
      };
      const where = {
        collectionId,
        ...(Object.keys(occurredAt).length > 0 ? { occurredAt } : {}),
        ...(query.actorUserId ? { actorUserId: query.actorUserId } : {}),
        ...(query.eventType ? { eventType: query.eventType } : {}),
        ...(isModeratorOnly ? { objectType: { in: moderatorObjectTypes } } : {}),
      };
      const [totalItems, items] = await Promise.all([
        tx.auditEvent.count({ where }),
        tx.auditEvent.findMany({
          where,
          orderBy: { occurredAt: 'desc' },
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
      ]);

      return {
        items: items.map((event) => ({
          id: event.id,
          occurredAt: event.occurredAt,
          actorType: event.actorType,
          actorUserId: event.actorUserId,
          eventType: event.eventType,
          objectType: event.objectType,
          objectId: event.objectId,
          collectionId: event.collectionId,
          before: event.before,
          after: event.after,
          ipAddress: event.ipAddress,
          userAgent: event.userAgent,
        })),
        page: query.page,
        pageSize: query.pageSize,
        totalItems,
      };
    });
  }
}
