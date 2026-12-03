import { BadRequestException, Injectable } from '@nestjs/common';
import { z } from 'zod';
import {
  conflict,
  forbidden,
  invalidStateTransition,
  notFound,
} from '../common/http/api-errors.js';
import { type AuditEventWrite, UnitOfWorkService } from '../database/unit-of-work.service.js';
import {
  AuditActorType,
  AuditObjectType,
  type Collection,
  CollectionAccess,
  CollectionAmountType,
  CollectionStatus,
  CollectionType,
  MemberStatus,
  PaymentMethod,
  type Prisma,
  type Stage,
  type User,
  UserRole,
  UserStatus,
} from '../generated/prisma/client.js';
import { collectionDetailsProjection, collectionListProjection } from './collection-projection.js';
import {
  buildCreatedStagePlan,
  buildDeletedStagePlan,
  buildUpdatedStagePlan,
  dateIsBefore,
  generateStagePlan,
  type StagePlanInput,
  type StagePlanRow,
  utcToday,
  validateStagePlan,
} from './stage-policy.js';

const dateSchema = z.iso.date();
const paymentMethodsSchema = z
  .array(z.enum(PaymentMethod))
  .min(1)
  .refine((methods) => new Set(methods).size === methods.length);
const stageInputSchema = z.object({
  endDate: dateSchema,
  fixedAmountMinor: z.number().int().min(1).optional(),
});
export const collectionCreateSchema = z.object({
  title: z.string().trim().min(1).max(200),
  goal: z.string().trim().min(1).max(500),
  description: z.string().max(10000),
  startDate: dateSchema,
  endDate: dateSchema,
  type: z.enum(CollectionType).default(CollectionType.regular),
  amountType: z.enum(CollectionAmountType).default(CollectionAmountType.fixed),
  fixedAmountMinor: z.number().int().min(1).optional(),
  paymentMethods: paymentMethodsSchema.default([PaymentMethod.bank_transfer]),
  requireReceipt: z.boolean().default(true),
  access: z.enum(CollectionAccess).default(CollectionAccess.closed),
  visibility: z
    .object({ members: z.boolean(), amounts: z.boolean(), comments: z.boolean() })
    .default({ members: true, amounts: true, comments: true }),
  stages: z.array(stageInputSchema).min(2).optional(),
  memberUserIds: z.array(z.uuid()).optional(),
});
export const collectionUpdateSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    goal: z.string().trim().min(1).max(500).optional(),
    description: z.string().max(10000).optional(),
    endDate: dateSchema.optional(),
    paymentMethods: paymentMethodsSchema.optional(),
    requireReceipt: z.boolean().optional(),
    access: z.enum(CollectionAccess).optional(),
    visibility: z
      .object({ members: z.boolean(), amounts: z.boolean(), comments: z.boolean() })
      .optional(),
    type: z.enum(CollectionType).optional(),
    amountType: z.enum(CollectionAmountType).optional(),
    fixedAmountMinor: z.number().int().min(1).optional(),
    startDate: dateSchema.optional(),
    stages: z.array(stageInputSchema).min(2).optional(),
  })
  .refine((value) => Object.keys(value).length > 0);
export const collectionQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(CollectionStatus).optional(),
});
export const stagePreviewSchema = z.object({
  frequency: z.enum(['weekly', 'monthly']),
  fixedAmountMinor: z.number().int().min(1).optional(),
});
export const stageUpsertSchema = stageInputSchema;

type Tx = Prisma.TransactionClient;

function badRequest(message: string): never {
  throw new BadRequestException({ code: 'validation_failed', message });
}

function date(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}
function dateString(value: Date): string {
  return value.toISOString().slice(0, 10);
}
function serializeStage(stage: Stage) {
  return {
    id: stage.id,
    collectionId: stage.collectionId,
    sequence: stage.sequence,
    startDate: dateString(stage.startDate),
    endDate: dateString(stage.endDate),
    fixedAmountMinor: stage.fixedAmountMinor,
    deletedAt: stage.deletedAt,
  };
}
function normalizeVisibility(input: { members: boolean; amounts: boolean; comments: boolean }) {
  return {
    members: input.members,
    amounts: input.members ? input.amounts : false,
    comments: input.comments,
  };
}

function validateRegularAmount(
  type: CollectionType,
  amountType: CollectionAmountType,
  fixedAmountMinor: number | null | undefined,
): void {
  if (type === CollectionType.staged) {
    if (fixedAmountMinor !== null && fixedAmountMinor !== undefined) {
      badRequest('fixedAmountMinor is defined per stage for staged collections');
    }
    return;
  }
  if (amountType === CollectionAmountType.fixed && !fixedAmountMinor) {
    badRequest('fixedAmountMinor is required for a fixed-amount regular collection');
  }
  if (amountType === CollectionAmountType.free && fixedAmountMinor) {
    badRequest('fixedAmountMinor must be omitted for a free-amount collection');
  }
}

function validateCreate(input: z.output<typeof collectionCreateSchema>): StagePlanRow[] {
  if (dateIsBefore(input.endDate, input.startDate)) {
    badRequest('endDate must not be earlier than startDate');
  }
  validateRegularAmount(input.type, input.amountType, input.fixedAmountMinor);
  if (input.type === CollectionType.regular) {
    if (input.stages) badRequest('stages are allowed only for staged collections');
    return [];
  }
  if (!input.stages) badRequest('staged collection requires at least two stages');
  try {
    return validateStagePlan(input.startDate, input.endDate, input.amountType, input.stages);
  } catch (error) {
    badRequest(error instanceof Error ? error.message : 'Invalid stage plan');
  }
}

async function activeStages(tx: Tx, collectionId: string): Promise<Stage[]> {
  return tx.stage.findMany({
    where: { collectionId, deletedAt: null },
    orderBy: { sequence: 'asc' },
  });
}

async function details(tx: Tx, user: User, collection: Collection) {
  const withRelations = await tx.collection.findUniqueOrThrow({
    where: { id: collection.id },
    include: {
      stages: {
        where: { deletedAt: null },
        orderBy: { sequence: 'asc' },
      },
      members: {
        include: { user: true },
        orderBy: { createdAt: 'asc' },
      },
      contributions: {
        orderBy: { createdAt: 'asc' },
        include: {
          receipt: true,
          notes: {
            where: { deletedAt: null },
            orderBy: { createdAt: 'asc' },
          },
        },
      },
    },
  });
  return collectionDetailsProjection(user, withRelations);
}

function assertModeratorOrAdmin(user: User): void {
  if (user.role === UserRole.user) forbidden();
}

function assertCanEditByStatus(actor: User, collection: Collection): void {
  if (actor.role === UserRole.admin) return;
  if (
    actor.role === UserRole.moderator &&
    (collection.status === CollectionStatus.draft || collection.status === CollectionStatus.active)
  ) {
    return;
  }
  forbidden();
}

function stageSnapshot(stages: readonly Stage[]) {
  return stages.map((stage) => ({
    sequence: stage.sequence,
    startDate: dateString(stage.startDate),
    endDate: dateString(stage.endDate),
    fixedAmountMinor: stage.fixedAmountMinor,
  }));
}

function collectionSnapshot(collection: Collection, stages: readonly Stage[]) {
  return {
    title: collection.title,
    goal: collection.goal,
    description: collection.description,
    startDate: dateString(collection.startDate),
    endDate: dateString(collection.endDate),
    type: collection.type,
    amountType: collection.amountType,
    fixedAmountMinor: collection.fixedAmountMinor,
    paymentMethods: [...collection.paymentMethods].sort(),
    requireReceipt: collection.requireReceipt,
    access: collection.access,
    visibility: {
      members: collection.visibilityMembers,
      amounts: collection.visibilityAmounts,
      comments: collection.visibilityComments,
    },
    stages: stageSnapshot(stages),
  };
}

function diffSnapshots(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): { before: Record<string, unknown>; after: Record<string, unknown> } {
  const changedBefore: Record<string, unknown> = {};
  const changedAfter: Record<string, unknown> = {};
  for (const key of Object.keys(after)) {
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
      changedBefore[key] = before[key];
      changedAfter[key] = after[key];
    }
  }
  return { before: changedBefore, after: changedAfter };
}

function existingStagesForPlan(stages: readonly Stage[]) {
  return stages.map((stage) => ({
    id: stage.id,
    sequence: stage.sequence,
    startDate: dateString(stage.startDate),
    endDate: dateString(stage.endDate),
    fixedAmountMinor: stage.fixedAmountMinor,
  }));
}

function inputsFromStages(stages: readonly Stage[]): StagePlanInput[] {
  return stages.map((stage) => ({
    endDate: dateString(stage.endDate),
    ...(stage.fixedAmountMinor === null ? {} : { fixedAmountMinor: stage.fixedAmountMinor }),
  }));
}

function assignExistingIds(
  inputs: readonly StagePlanInput[],
  existing: readonly Stage[],
): StagePlanInput[] {
  const used = new Set<string>();
  return inputs.map((input) => {
    const match = existing.find(
      (stage) =>
        !used.has(stage.id) &&
        dateString(stage.endDate) === input.endDate &&
        stage.fixedAmountMinor === (input.fixedAmountMinor ?? null),
    );
    if (!match) return input;
    used.add(match.id);
    return { ...input, id: match.id } as StagePlanInput;
  });
}

function rowsWithIds(plan: StagePlanRow[], inputs: readonly (StagePlanInput & { id?: string })[]) {
  return plan.map((row, index) => ({ ...row, id: inputs[index]?.id }));
}

async function rewriteStagePlan(
  tx: Tx,
  collectionId: string,
  existing: readonly Stage[],
  rows: readonly StagePlanRow[],
): Promise<Stage[]> {
  const existingById = new Map(existing.map((stage) => [stage.id, stage]));
  for (const stage of existing) {
    await tx.stage.update({
      where: { id: stage.id },
      data: { sequence: stage.sequence + 100_000 },
    });
  }

  const keptIds = new Set<string>();
  for (const row of rows) {
    if (row.id && existingById.has(row.id)) {
      keptIds.add(row.id);
      await tx.stage.update({
        where: { id: row.id },
        data: {
          sequence: row.sequence,
          startDate: date(row.startDate),
          endDate: date(row.endDate),
          fixedAmountMinor: row.fixedAmountMinor,
          deletedAt: null,
        },
      });
    } else {
      const created = await tx.stage.create({
        data: {
          collectionId,
          sequence: row.sequence,
          startDate: date(row.startDate),
          endDate: date(row.endDate),
          fixedAmountMinor: row.fixedAmountMinor,
        },
      });
      keptIds.add(created.id);
    }
  }

  const now = new Date();
  for (const stage of existing) {
    if (!keptIds.has(stage.id)) {
      await tx.stage.update({
        where: { id: stage.id },
        data: { deletedAt: now, sequence: stage.sequence },
      });
    }
  }
  return activeStages(tx, collectionId);
}

async function reassignOrphanedStartStages(params: {
  tx: Tx;
  recordAudit: (data: AuditEventWrite) => Promise<unknown>;
  actor: User;
  collectionId: string;
  stagesBefore: readonly Stage[];
  stagesAfter: readonly Stage[];
  isStaged: boolean;
}): Promise<void> {
  const { tx, recordAudit, actor, collectionId, stagesBefore, stagesAfter, isStaged } = params;
  const activeAfterIds = new Set(stagesAfter.map((stage) => stage.id));
  const orphanedById = new Map(
    stagesBefore.filter((stage) => !activeAfterIds.has(stage.id)).map((stage) => [stage.id, stage]),
  );
  const members = await tx.collectionMember.findMany({ where: { collectionId } });
  const sortedAfter = [...stagesAfter].sort((left, right) => left.sequence - right.sequence);

  for (const member of members) {
    const orphaned = member.startStageId ? orphanedById.get(member.startStageId) : undefined;
    const needsReassignment = isStaged
      ? member.startStageId === null || !activeAfterIds.has(member.startStageId)
      : member.startStageId !== null;
    if (!needsReassignment) continue;

    let replacementId: string | null;
    if (!isStaged || sortedAfter.length === 0) {
      replacementId = null;
    } else {
      const oldStartDate = orphaned ? dateString(orphaned.startDate) : null;
      const covering = oldStartDate
        ? (sortedAfter.find((stage) => dateString(stage.endDate) >= oldStartDate) ??
          sortedAfter.at(-1))
        : undefined;
      replacementId = (covering ?? sortedAfter[0])?.id ?? null;
    }

    if (replacementId === member.startStageId) continue;
    await tx.collectionMember.update({
      where: { id: member.id },
      data: { startStageId: replacementId },
    });
    await recordAudit({
      actorType: AuditActorType.user,
      actorUserId: actor.id,
      eventType: 'collection.member_start_stage_changed',
      objectType: AuditObjectType.member,
      objectId: member.id,
      collectionId,
      before: { startStageId: member.startStageId },
      after: { startStageId: replacementId },
    });
  }
}

function auditJsonStage(stage: Stage): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(serializeStage(stage))) as Prisma.InputJsonValue;
}

function sameStageValues(left: Stage, right: Stage): boolean {
  return (
    left.sequence === right.sequence &&
    dateString(left.startDate) === dateString(right.startDate) &&
    dateString(left.endDate) === dateString(right.endDate) &&
    left.fixedAmountMinor === right.fixedAmountMinor &&
    left.deletedAt?.getTime() === right.deletedAt?.getTime()
  );
}

async function auditChangedExistingStages(params: {
  recordAudit: (data: AuditEventWrite) => Promise<unknown>;
  actor: User;
  collectionId: string;
  before: readonly Stage[];
  after: readonly Stage[];
  excludedStageIds?: ReadonlySet<string>;
}): Promise<void> {
  const afterById = new Map(params.after.map((stage) => [stage.id, stage]));
  for (const beforeStage of params.before) {
    if (params.excludedStageIds?.has(beforeStage.id)) continue;
    const afterStage = afterById.get(beforeStage.id);
    if (!afterStage || sameStageValues(beforeStage, afterStage)) continue;
    await params.recordAudit({
      actorType: AuditActorType.user,
      actorUserId: params.actor.id,
      eventType: 'collection.stage_updated',
      objectType: AuditObjectType.stage,
      objectId: beforeStage.id,
      collectionId: params.collectionId,
      before: auditJsonStage(beforeStage),
      after: auditJsonStage(afterStage),
    });
  }
}

function planOrBadRequest(build: () => StagePlanRow[]): StagePlanRow[] {
  try {
    return build();
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Invalid stage plan';
    if (message === 'Stage not found') notFound();
    if (message.includes('Started stages') || message.includes('Only future stages')) {
      conflict(message);
    }
    badRequest(message);
  }
}

@Injectable()
export class CollectionsService {
  constructor(private readonly unitOfWork: UnitOfWorkService) {}

  async list(user: User, query: z.output<typeof collectionQuerySchema>) {
    return this.unitOfWork.execute(async ({ tx }) => {
      const privileged = user.role !== UserRole.user;
      const visibleToUser: Prisma.CollectionWhereInput = privileged
        ? {}
        : {
            status: { not: CollectionStatus.draft },
            OR: [
              { access: CollectionAccess.open },
              { members: { some: { userId: user.id, status: MemberStatus.active } } },
              { type: CollectionType.staged, members: { some: { userId: user.id } } },
            ],
          };
      const where: Prisma.CollectionWhereInput = {
        AND: [visibleToUser, ...(query.status ? [{ status: query.status }] : [])],
      };
      const [totalItems, rows] = await Promise.all([
        tx.collection.count({ where }),
        tx.collection.findMany({
          where,
          include: { members: { where: { userId: user.id }, take: 1 } },
          orderBy: { createdAt: 'desc' },
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
      ]);
      const items = await Promise.all(
        rows.map(async (row) =>
          collectionListProjection({
            collection: row,
            membership: row.members[0],
            user,
            memberCount: await tx.collectionMember.count({
              where: { collectionId: row.id, status: MemberStatus.active },
            }),
          }),
        ),
      );
      return { items, page: query.page, pageSize: query.pageSize, totalItems };
    });
  }

  async create(actor: User, input: z.output<typeof collectionCreateSchema>) {
    assertModeratorOrAdmin(actor);
    const stagePlan = validateCreate(input);
    const visibility = normalizeVisibility(input.visibility);
    return this.unitOfWork.execute(async ({ tx, recordAudit }) => {
      const requestedMemberIds = input.memberUserIds;
      let memberIds: string[];
      if (requestedMemberIds) {
        const uniqueIds = [...new Set(requestedMemberIds)];
        const activeCount = await tx.user.count({
          where: { id: { in: uniqueIds }, status: UserStatus.active, deletedAt: null },
        });
        if (activeCount !== uniqueIds.length) {
          badRequest('memberUserIds must contain only existing active users');
        }
        memberIds = uniqueIds;
      } else {
        memberIds = (
          await tx.user.findMany({
            where: { status: UserStatus.active, deletedAt: null },
            select: { id: true },
          })
        ).map((user) => user.id);
      }

      const collection = await tx.collection.create({
        data: {
          title: input.title,
          goal: input.goal,
          description: input.description,
          startDate: date(input.startDate),
          endDate: date(input.endDate),
          type: input.type,
          amountType: input.amountType,
          fixedAmountMinor:
            input.type === CollectionType.regular && input.amountType === CollectionAmountType.fixed
              ? (input.fixedAmountMinor ?? null)
              : null,
          paymentMethods: input.paymentMethods,
          requireReceipt: input.requireReceipt,
          access: input.access,
          visibilityMembers: visibility.members,
          visibilityAmounts: visibility.amounts,
          visibilityComments: visibility.comments,
          authorUserId: actor.id,
        },
      });

      let firstStageId: string | null = null;
      for (const row of stagePlan) {
        const stage = await tx.stage.create({
          data: {
            collectionId: collection.id,
            sequence: row.sequence,
            startDate: date(row.startDate),
            endDate: date(row.endDate),
            fixedAmountMinor: row.fixedAmountMinor,
          },
        });
        firstStageId ??= stage.id;
      }

      for (const userId of memberIds) {
        const member = await tx.collectionMember.create({
          data: { collectionId: collection.id, userId, startStageId: firstStageId },
        });
        await recordAudit({
          actorType: AuditActorType.user,
          actorUserId: actor.id,
          eventType: 'collection.member_added',
          objectType: AuditObjectType.member,
          objectId: member.id,
          collectionId: collection.id,
          after: {
            userId,
            status: member.status,
            startStageId: member.startStageId,
          },
        });
      }

      const stages = await activeStages(tx, collection.id);
      await recordAudit({
        actorType: AuditActorType.user,
        actorUserId: actor.id,
        eventType: 'collection.draft_created',
        objectType: AuditObjectType.collection,
        objectId: collection.id,
        collectionId: collection.id,
        after: collectionSnapshot(collection, stages),
      });
      return details(tx, actor, collection);
    });
  }

  async get(user: User, id: string) {
    return this.unitOfWork.execute(async ({ tx }) => {
      const collection = await tx.collection.findUnique({ where: { id } });
      if (!collection) notFound();
      const privileged = user.role !== UserRole.user;
      const membership = await tx.collectionMember.findFirst({
        where: { collectionId: id, userId: user.id },
      });
      const visible =
        privileged ||
        (collection.status !== CollectionStatus.draft &&
          (collection.access === CollectionAccess.open ||
            membership?.status === MemberStatus.active ||
            (collection.type === CollectionType.staged && membership !== null)));
      if (!visible) notFound();
      return details(tx, user, collection);
    });
  }

  async update(actor: User, id: string, input: z.output<typeof collectionUpdateSchema>) {
    assertModeratorOrAdmin(actor);
    return this.unitOfWork.execute(async ({ tx, recordAudit }) => {
      await tx.$queryRaw`SELECT id FROM collections WHERE id = ${id}::uuid FOR UPDATE`;
      const before = await tx.collection.findUnique({ where: { id } });
      if (!before) notFound();
      assertCanEditByStatus(actor, before);

      const stagesBefore = await activeStages(tx, id);
      const today = utcToday();
      const beforeStartDate = dateString(before.startDate);
      const beforeEndDate = dateString(before.endDate);
      const started =
        before.status !== CollectionStatus.draft && !dateIsBefore(today, beforeStartDate);
      const desiredType = input.type ?? before.type;
      const desiredAmountType = input.amountType ?? before.amountType;
      const desiredStartDate = input.startDate ?? beforeStartDate;
      const desiredEndDate = input.endDate ?? beforeEndDate;
      const desiredFixedAmount =
        desiredType === CollectionType.regular && desiredAmountType === CollectionAmountType.fixed
          ? (input.fixedAmountMinor ?? before.fixedAmountMinor)
          : null;
      const desiredPaymentMethods = input.paymentMethods ?? before.paymentMethods;
      const desiredRequireReceipt = input.requireReceipt ?? before.requireReceipt;
      const visibility = normalizeVisibility(
        input.visibility ?? {
          members: before.visibilityMembers,
          amounts: before.visibilityAmounts,
          comments: before.visibilityComments,
        },
      );

      if (input.stages !== undefined && desiredType !== CollectionType.staged) {
        badRequest('stages are allowed only for staged collections');
      }
      if (dateIsBefore(desiredEndDate, desiredStartDate)) {
        badRequest('endDate must not be earlier than startDate');
      }
      validateRegularAmount(desiredType, desiredAmountType, desiredFixedAmount);

      if (started) {
        if (
          (input.type !== undefined && input.type !== before.type) ||
          (input.amountType !== undefined && input.amountType !== before.amountType) ||
          (input.fixedAmountMinor !== undefined &&
            input.fixedAmountMinor !== before.fixedAmountMinor) ||
          (input.startDate !== undefined && input.startDate !== beforeStartDate) ||
          input.stages !== undefined
        ) {
          conflict('Fields locked after collection start cannot be changed');
        }
        if (before.paymentMethods.some((method) => !desiredPaymentMethods.includes(method))) {
          conflict('Payment methods can be added but not removed after collection start');
        }
        if (!before.requireReceipt && desiredRequireReceipt) {
          conflict('requireReceipt can only be turned off after collection start');
        }
        if (input.endDate !== undefined && dateIsBefore(desiredEndDate, beforeEndDate)) {
          conflict('endDate can only be moved to a later date after collection start');
        }
      }

      let replacementRows: StagePlanRow[] | null = null;
      if (desiredType === CollectionType.staged) {
        const explicitStages = input.stages;
        if (explicitStages && started) {
          conflict('Stages cannot be replaced wholesale after collection start');
        }
        const baseInputs =
          explicitStages ??
          (() => {
            const inputs = inputsFromStages(stagesBefore);
            const last = inputs.at(-1);
            if (last && desiredEndDate !== beforeEndDate) last.endDate = desiredEndDate;
            return inputs;
          })();
        if (
          before.type === CollectionType.regular &&
          input.type === CollectionType.staged &&
          !explicitStages
        ) {
          badRequest('stages are required when changing a collection to staged');
        }
        const rows = planOrBadRequest(() =>
          validateStagePlan(desiredStartDate, desiredEndDate, desiredAmountType, baseInputs),
        );
        const shouldRewrite =
          input.stages !== undefined ||
          before.type !== desiredType ||
          desiredAmountType !== before.amountType ||
          desiredStartDate !== beforeStartDate ||
          desiredEndDate !== beforeEndDate;
        if (shouldRewrite) {
          const inputsWithIds = assignExistingIds(baseInputs, stagesBefore);
          replacementRows = rowsWithIds(
            rows,
            inputsWithIds as (StagePlanInput & { id?: string })[],
          );
        }
      }

      if (
        started &&
        desiredType === CollectionType.staged &&
        desiredEndDate !== beforeEndDate &&
        replacementRows
      ) {
        const last = replacementRows.at(-1);
        if (!last || !dateIsBefore(today, last.startDate)) {
          conflict('The final stage cannot be changed after it has started');
        }
      }

      const collection = await tx.collection.update({
        where: { id },
        data: {
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.goal !== undefined ? { goal: input.goal } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          startDate: date(desiredStartDate),
          endDate: date(desiredEndDate),
          type: desiredType,
          amountType: desiredAmountType,
          fixedAmountMinor: desiredFixedAmount,
          paymentMethods: desiredPaymentMethods,
          requireReceipt: desiredRequireReceipt,
          ...(input.access !== undefined ? { access: input.access } : {}),
          visibilityMembers: visibility.members,
          visibilityAmounts: visibility.amounts,
          visibilityComments: visibility.comments,
        },
      });

      let stagesAfter = stagesBefore;
      const replacingAllStages =
        desiredType === CollectionType.regular && before.type === CollectionType.staged;
      if (replacingAllStages) {
        stagesAfter = await rewriteStagePlan(tx, id, stagesBefore, []);
      } else if (replacementRows) {
        stagesAfter = await rewriteStagePlan(tx, id, stagesBefore, replacementRows);
      } else {
        stagesAfter = await activeStages(tx, id);
      }

      if (replacingAllStages || replacementRows) {
        await reassignOrphanedStartStages({
          tx,
          recordAudit,
          actor,
          collectionId: id,
          stagesBefore,
          stagesAfter,
          isStaged: desiredType === CollectionType.staged,
        });
      }

      const diff = diffSnapshots(
        collectionSnapshot(before, stagesBefore),
        collectionSnapshot(collection, stagesAfter),
      );
      if (Object.keys(diff.after).length > 0) {
        await recordAudit({
          actorType: AuditActorType.user,
          actorUserId: actor.id,
          eventType: 'collection.updated',
          objectType: AuditObjectType.collection,
          objectId: id,
          collectionId: id,
          before: diff.before as Prisma.InputJsonValue,
          after: diff.after as Prisma.InputJsonValue,
        });
      }
      return details(tx, actor, collection);
    });
  }

  async transition(actor: User, id: string, action: 'publish' | 'complete' | 'cancel') {
    assertModeratorOrAdmin(actor);
    return this.unitOfWork.execute(async ({ tx, recordAudit }) => {
      const before = await tx.collection.findUnique({ where: { id } });
      if (!before) notFound();
      const now = new Date();
      let where: Prisma.CollectionWhereInput;
      let data: Prisma.CollectionUpdateInput;
      if (action === 'publish') {
        if (dateIsBefore(dateString(before.startDate), utcToday())) {
          conflict('startDate must not be earlier than current UTC date');
        }
        if (before.type === CollectionType.staged) {
          const stages = await activeStages(tx, id);
          planOrBadRequest(() =>
            validateStagePlan(
              dateString(before.startDate),
              dateString(before.endDate),
              before.amountType,
              inputsFromStages(stages),
            ),
          );
        }
        where = { id, status: CollectionStatus.draft };
        data = { status: CollectionStatus.active };
      } else if (action === 'complete') {
        where = { id, status: CollectionStatus.active };
        data = { status: CollectionStatus.completed, completedAt: now };
      } else {
        where = { id, status: { in: [CollectionStatus.draft, CollectionStatus.active] } };
        data = { status: CollectionStatus.cancelled, cancelledAt: now };
      }
      const updated = await tx.collection.updateMany({ where, data });
      if (updated.count !== 1) invalidStateTransition('Invalid collection state transition');
      const collection = await tx.collection.findUniqueOrThrow({ where: { id } });
      await recordAudit({
        actorType: AuditActorType.user,
        actorUserId: actor.id,
        eventType: `collection.${action === 'publish' ? 'published' : action === 'complete' ? 'completed' : 'cancelled'}`,
        objectType: AuditObjectType.collection,
        objectId: id,
        collectionId: id,
        before: { status: before.status },
        after: { status: collection.status },
      });
      return details(tx, actor, collection);
    });
  }

  async completeExpiredCollections(): Promise<number> {
    return this.unitOfWork.execute(async ({ tx, recordAudit }) => {
      const today = utcToday();
      const expired = await tx.collection.findMany({
        where: { status: CollectionStatus.active, endDate: { lt: date(today) } },
      });
      const now = new Date();
      let completed = 0;
      for (const collection of expired) {
        const updated = await tx.collection.updateMany({
          where: { id: collection.id, status: CollectionStatus.active },
          data: { status: CollectionStatus.completed, completedAt: now },
        });
        if (updated.count !== 1) continue;
        completed += 1;
        await recordAudit({
          actorType: AuditActorType.system,
          eventType: 'collection.completed',
          objectType: AuditObjectType.collection,
          objectId: collection.id,
          collectionId: collection.id,
          before: { status: collection.status },
          after: { status: CollectionStatus.completed },
        });
      }
      return completed;
    });
  }

  async previewStages(actor: User, id: string, input: z.output<typeof stagePreviewSchema>) {
    assertModeratorOrAdmin(actor);
    return this.unitOfWork.execute(async ({ tx }) => {
      const collection = await tx.collection.findUnique({ where: { id } });
      if (!collection) notFound();
      assertCanEditByStatus(actor, collection);
      if (collection.type !== CollectionType.staged) conflict('Collection is not staged');
      try {
        return {
          stages: generateStagePlan(
            dateString(collection.startDate),
            dateString(collection.endDate),
            input.frequency,
            input.fixedAmountMinor,
          ),
        };
      } catch (error) {
        badRequest(error instanceof Error ? error.message : 'Unable to generate stage preview');
      }
    });
  }

  private async loadStageCollection(tx: Tx, actor: User, collectionId: string) {
    await tx.$queryRaw`SELECT id FROM collections WHERE id = ${collectionId}::uuid FOR UPDATE`;
    const collection = await tx.collection.findUnique({ where: { id: collectionId } });
    if (!collection) notFound();
    assertCanEditByStatus(actor, collection);
    if (collection.type !== CollectionType.staged) conflict('Collection is not staged');
    const stages = await activeStages(tx, collectionId);
    const locked =
      collection.status !== CollectionStatus.draft &&
      !dateIsBefore(utcToday(), dateString(collection.startDate));
    return { collection, stages, locked };
  }

  async createStage(actor: User, collectionId: string, input: z.output<typeof stageUpsertSchema>) {
    assertModeratorOrAdmin(actor);
    return this.unitOfWork.execute(async ({ tx, recordAudit }) => {
      const { collection, stages, locked } = await this.loadStageCollection(
        tx,
        actor,
        collectionId,
      );
      const rows = planOrBadRequest(() =>
        buildCreatedStagePlan({
          collectionStartDate: dateString(collection.startDate),
          collectionEndDate: dateString(collection.endDate),
          amountType: collection.amountType,
          existing: existingStagesForPlan(stages),
          input,
          today: utcToday(),
          locked,
        }),
      );
      const newRow = rows.find((row) => !row.id);
      const after = await rewriteStagePlan(tx, collectionId, stages, rows);
      const created = after.find(
        (stage) =>
          newRow &&
          stage.sequence === newRow.sequence &&
          !stages.some((old) => old.id === stage.id),
      );
      if (!created) throw new Error('Created stage was not persisted');
      await auditChangedExistingStages({
        recordAudit,
        actor,
        collectionId,
        before: stages,
        after,
      });
      await recordAudit({
        actorType: AuditActorType.user,
        actorUserId: actor.id,
        eventType: 'collection.stage_added',
        objectType: AuditObjectType.stage,
        objectId: created.id,
        collectionId,
        after: serializeStage(created),
      });
      return serializeStage(created);
    });
  }

  async updateStage(
    actor: User,
    collectionId: string,
    stageId: string,
    input: z.output<typeof stageUpsertSchema>,
  ) {
    assertModeratorOrAdmin(actor);
    return this.unitOfWork.execute(async ({ tx, recordAudit }) => {
      const { collection, stages, locked } = await this.loadStageCollection(
        tx,
        actor,
        collectionId,
      );
      if (!stages.some((stage) => stage.id === stageId)) notFound();
      const rows = planOrBadRequest(() =>
        buildUpdatedStagePlan({
          collectionStartDate: dateString(collection.startDate),
          collectionEndDate: dateString(collection.endDate),
          amountType: collection.amountType,
          existing: existingStagesForPlan(stages),
          stageId,
          input,
          today: utcToday(),
          locked,
        }),
      );
      const beforeStage = stages.find((stage) => stage.id === stageId);
      const afterStages = await rewriteStagePlan(tx, collectionId, stages, rows);
      const updated = await tx.stage.findUniqueOrThrow({ where: { id: stageId } });
      await auditChangedExistingStages({
        recordAudit,
        actor,
        collectionId,
        before: stages,
        after: afterStages,
        excludedStageIds: new Set([stageId]),
      });
      await recordAudit({
        actorType: AuditActorType.user,
        actorUserId: actor.id,
        eventType: 'collection.stage_updated',
        objectType: AuditObjectType.stage,
        objectId: stageId,
        collectionId,
        ...(beforeStage
          ? {
              before: JSON.parse(
                JSON.stringify(serializeStage(beforeStage)),
              ) as Prisma.InputJsonValue,
            }
          : {}),
        after: JSON.parse(JSON.stringify(serializeStage(updated))) as Prisma.InputJsonValue,
      });
      return serializeStage(updated);
    });
  }

  async deleteStage(actor: User, collectionId: string, stageId: string) {
    assertModeratorOrAdmin(actor);
    return this.unitOfWork.execute(async ({ tx, recordAudit }) => {
      const { collection, stages, locked } = await this.loadStageCollection(
        tx,
        actor,
        collectionId,
      );
      const target = stages.find((stage) => stage.id === stageId);
      if (!target) notFound();
      const rows = planOrBadRequest(() =>
        buildDeletedStagePlan({
          collectionStartDate: dateString(collection.startDate),
          collectionEndDate: dateString(collection.endDate),
          amountType: collection.amountType,
          existing: existingStagesForPlan(stages),
          stageId,
          today: utcToday(),
          locked,
        }),
      );
      const afterStages = await rewriteStagePlan(tx, collectionId, stages, rows);
      await reassignOrphanedStartStages({
        tx,
        recordAudit,
        actor,
        collectionId,
        stagesBefore: stages,
        stagesAfter: afterStages,
        isStaged: true,
      });
      await auditChangedExistingStages({
        recordAudit,
        actor,
        collectionId,
        before: stages,
        after: afterStages,
        excludedStageIds: new Set([stageId]),
      });
      await recordAudit({
        actorType: AuditActorType.user,
        actorUserId: actor.id,
        eventType: 'collection.stage_deleted',
        objectType: AuditObjectType.stage,
        objectId: stageId,
        collectionId,
        before: serializeStage(target),
      });
    });
  }
}
