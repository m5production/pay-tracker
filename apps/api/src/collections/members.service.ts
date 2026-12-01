import { BadRequestException, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { serializeUser } from '../auth/user-serializer.js';
import {
  conflict,
  forbidden,
  memberAlreadyExists,
  memberHasActiveContribution,
  notFound,
} from '../common/http/api-errors.js';
import { UnitOfWorkService } from '../database/unit-of-work.service.js';
import {
  AuditActorType,
  AuditObjectType,
  type Collection,
  type CollectionMember,
  CollectionStatus,
  CollectionType,
  ContributionStatus,
  MemberStatus,
  type Prisma,
  type Stage,
  type User,
  UserRole,
  UserStatus,
} from '../generated/prisma/client.js';
import { dateIsBefore, utcToday } from './stage-policy.js';

export const memberCreateSchema = z.object({
  userId: z.uuid(),
  startStageId: z.uuid().optional(),
});
export const memberUpdateSchema = z.object({ startStageId: z.uuid() });
export const memberQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

type Tx = Prisma.TransactionClient;
type MemberWithUser = CollectionMember & { user: User };

function badRequest(message: string): never {
  throw new BadRequestException({ code: 'validation_failed', message });
}
function dayString(value: Date): string {
  return value.toISOString().slice(0, 10);
}
function serializeMember(member: MemberWithUser) {
  return {
    id: member.id,
    collectionId: member.collectionId,
    user: serializeUser(member.user),
    status: member.status,
    startStageId: member.startStageId,
    createdAt: member.createdAt,
    removedAt: member.removedAt,
    removedByUserId: member.removedByUserId,
  };
}
function assertCanEdit(actor: User, collection: Collection): void {
  if (actor.role === UserRole.admin) return;
  if (
    actor.role === UserRole.moderator &&
    (collection.status === CollectionStatus.draft || collection.status === CollectionStatus.active)
  )
    return;
  forbidden();
}
async function loadCollection(tx: Tx, actor: User, collectionId: string): Promise<Collection> {
  await tx.$queryRaw`SELECT id FROM collections WHERE id = ${collectionId}::uuid FOR UPDATE`;
  const collection = await tx.collection.findUnique({ where: { id: collectionId } });
  if (!collection) notFound();
  assertCanEdit(actor, collection);
  return collection;
}
async function loadMember(tx: Tx, collectionId: string, memberId: string): Promise<MemberWithUser> {
  const member = await tx.collectionMember.findFirst({
    where: { id: memberId, collectionId },
    include: { user: true },
  });
  if (!member) notFound();
  return member;
}
async function activeStages(tx: Tx, collectionId: string): Promise<Stage[]> {
  return tx.stage.findMany({
    where: { collectionId, deletedAt: null },
    orderBy: { sequence: 'asc' },
  });
}
function defaultStartStage(stages: readonly Stage[], collection: Collection): Stage | null {
  if (collection.type !== CollectionType.staged) return null;
  const today = utcToday();
  if (dateIsBefore(today, dayString(collection.startDate))) return stages[0] ?? null;
  return (
    stages.find(
      (stage) =>
        !dateIsBefore(today, dayString(stage.startDate)) &&
        !dateIsBefore(dayString(stage.endDate), today),
    ) ??
    stages.at(-1) ??
    null
  );
}

@Injectable()
export class MembersService {
  constructor(private readonly unitOfWork: UnitOfWorkService) {}

  async list(actor: User, collectionId: string, query: z.output<typeof memberQuerySchema>) {
    if (actor.role === UserRole.user) forbidden();
    return this.unitOfWork.execute(async ({ tx }) => {
      const collection = await tx.collection.findUnique({ where: { id: collectionId } });
      if (!collection) notFound();
      const where = { collectionId };
      const [totalItems, items] = await Promise.all([
        tx.collectionMember.count({ where }),
        tx.collectionMember.findMany({
          where,
          include: { user: true },
          orderBy: { createdAt: 'asc' },
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
      ]);
      return {
        items: items.map(serializeMember),
        page: query.page,
        pageSize: query.pageSize,
        totalItems,
      };
    });
  }

  async add(actor: User, collectionId: string, input: z.output<typeof memberCreateSchema>) {
    return this.unitOfWork.execute(async ({ tx, recordAudit }) => {
      const collection = await loadCollection(tx, actor, collectionId);
      const user = await tx.user.findUnique({ where: { id: input.userId } });
      if (!user || user.status !== UserStatus.active || user.deletedAt) {
        badRequest('Only an existing active user can be added as a member');
      }
      const existing = await tx.collectionMember.findFirst({
        where: { collectionId, userId: input.userId },
      });
      if (existing?.status === MemberStatus.active)
        memberAlreadyExists('User is already an active member');
      if (existing)
        memberAlreadyExists('Removed member must be restored through the restore endpoint');

      const stages = await activeStages(tx, collectionId);
      let startStageId: string | null = null;
      if (collection.type === CollectionType.staged) {
        if (input.startStageId) {
          const stage = stages.find((item) => item.id === input.startStageId);
          if (!stage) badRequest('startStageId must reference an active stage of this collection');
          startStageId = stage.id;
        } else {
          startStageId = defaultStartStage(stages, collection)?.id ?? null;
        }
        if (!startStageId) badRequest('Staged collection has no active stages');
      } else if (input.startStageId) {
        badRequest('startStageId is allowed only for staged collections');
      }

      const member = await tx.collectionMember.create({
        data: { collectionId, userId: input.userId, startStageId },
        include: { user: true },
      });
      await recordAudit({
        actorType: AuditActorType.user,
        actorUserId: actor.id,
        eventType: 'collection.member_added',
        objectType: AuditObjectType.member,
        objectId: member.id,
        collectionId,
        after: serializeMember(member) as Prisma.InputJsonValue,
      });
      return serializeMember(member);
    });
  }

  async update(
    actor: User,
    collectionId: string,
    memberId: string,
    input: z.output<typeof memberUpdateSchema>,
  ) {
    return this.unitOfWork.execute(async ({ tx, recordAudit }) => {
      const collection = await loadCollection(tx, actor, collectionId);
      if (collection.type !== CollectionType.staged)
        conflict('startStage exists only in staged collections');
      const before = await loadMember(tx, collectionId, memberId);
      const stages = await activeStages(tx, collectionId);
      const target = stages.find((stage) => stage.id === input.startStageId);
      if (!target) badRequest('startStageId must reference an active stage of this collection');
      const activeContributions = await tx.contribution.findMany({
        where: {
          memberId,
          status: { in: [ContributionStatus.pending, ContributionStatus.confirmed] },
          stageId: { not: null },
        },
        select: { stageId: true },
      });
      const contributedSequences = activeContributions
        .map((contribution) => stages.find((stage) => stage.id === contribution.stageId)?.sequence)
        .filter((sequence): sequence is number => sequence !== undefined);
      if (contributedSequences.some((sequence) => sequence < target.sequence)) {
        memberHasActiveContribution(
          'startStage cannot be moved after a stage with an active contribution',
        );
      }
      const member = await tx.collectionMember.update({
        where: { id: memberId },
        data: { startStageId: target.id },
        include: { user: true },
      });
      await recordAudit({
        actorType: AuditActorType.user,
        actorUserId: actor.id,
        eventType: 'collection.member_start_stage_changed',
        objectType: AuditObjectType.member,
        objectId: memberId,
        collectionId,
        before: { startStageId: before.startStageId },
        after: { startStageId: member.startStageId },
      });
      return serializeMember(member);
    });
  }

  async remove(actor: User, collectionId: string, memberId: string) {
    const result = await this.unitOfWork.execute(async ({ tx, recordAudit }) => {
      const collection = await loadCollection(tx, actor, collectionId);
      const before = await loadMember(tx, collectionId, memberId);
      if (collection.type === CollectionType.regular) {
        const activeCount = await tx.contribution.count({
          where: {
            memberId,
            status: { in: [ContributionStatus.pending, ContributionStatus.confirmed] },
          },
        });
        if (activeCount > 0) {
          await recordAudit({
            actorType: AuditActorType.user,
            actorUserId: actor.id,
            eventType: 'collection.member_removal_refused',
            objectType: AuditObjectType.member,
            objectId: memberId,
            collectionId,
            after: { reason: 'active_contribution', activeContributionCount: activeCount },
          });
          return { refused: true };
        }
      }
      const now = new Date();
      const updated = await tx.collectionMember.updateMany({
        where: { id: memberId, status: MemberStatus.active },
        data: { status: MemberStatus.removed, removedAt: now, removedByUserId: actor.id },
      });
      if (updated.count !== 1) conflict('Member is not active');
      await recordAudit({
        actorType: AuditActorType.user,
        actorUserId: actor.id,
        eventType: 'collection.member_removed',
        objectType: AuditObjectType.member,
        objectId: memberId,
        collectionId,
        before: { status: before.status },
        after: {
          status: MemberStatus.removed,
          removedAt: now.toISOString(),
          removedByUserId: actor.id,
        },
      });
      return { refused: false };
    });
    if (result.refused)
      memberHasActiveContribution('Member has an active contribution and cannot be removed');
  }

  async restore(actor: User, collectionId: string, memberId: string) {
    return this.unitOfWork.execute(async ({ tx, recordAudit }) => {
      await loadCollection(tx, actor, collectionId);
      const before = await loadMember(tx, collectionId, memberId);
      const updated = await tx.collectionMember.updateMany({
        where: { id: memberId, status: MemberStatus.removed },
        data: { status: MemberStatus.active, removedAt: null, removedByUserId: null },
      });
      if (updated.count !== 1) conflict('Member is not removed');
      const member = await tx.collectionMember.findUniqueOrThrow({
        where: { id: memberId },
        include: { user: true },
      });
      await recordAudit({
        actorType: AuditActorType.user,
        actorUserId: actor.id,
        eventType: 'collection.member_restored',
        objectType: AuditObjectType.member,
        objectId: memberId,
        collectionId,
        before: { status: before.status },
        after: { status: member.status },
      });
      return serializeMember(member);
    });
  }
}
