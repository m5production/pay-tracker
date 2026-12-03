import { BadRequestException, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { contributionVisibility } from '../collections/contribution-visibility.js';
import { dateIsAfter, dateIsBefore, utcToday } from '../collections/stage-policy.js';
import {
  conflict,
  duplicateActiveContribution,
  forbidden,
  invalidStateTransition,
  notFound,
} from '../common/http/api-errors.js';
import { UnitOfWorkService } from '../database/unit-of-work.service.js';
import {
  AuditActorType,
  AuditObjectType,
  type Collection,
  CollectionAmountType,
  CollectionStatus,
  CollectionType,
  type Contribution,
  ContributionStatus,
  MemberStatus,
  PaymentMethod,
  type Prisma,
  type Receipt,
  ReceiptContentType,
  type Stage,
  type User,
  UserRole,
} from '../generated/prisma/client.js';

const dateSchema = z.iso.date();
export const contributionCreateSchema = z.object({
  memberId: z.uuid().optional(),
  stageId: z.uuid().optional(),
  amountMinor: z.number().int().min(1).optional(),
  paymentMethod: z.enum(PaymentMethod),
  paymentDate: dateSchema.optional(),
  receiptUploadId: z.uuid().optional(),
});
export const contributionQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(ContributionStatus).optional(),
  stageId: z.uuid().optional(),
  memberId: z.uuid().optional(),
});
export const contributionRejectSchema = z
  .object({ reason: z.string().trim().min(1).max(2000).optional() })
  .default({});
export const idempotencyKeySchema = z
  .string()
  .min(8)
  .max(128)
  .regex(/^[A-Za-z0-9._~-]+$/);

type Tx = Prisma.TransactionClient;
type WithReceipt = Contribution & { receipt?: Receipt | null };
function badRequest(message: string): never {
  throw new BadRequestException({ code: 'validation_failed', message });
}
function day(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}
function dayString(value: Date): string {
  return value.toISOString().slice(0, 10);
}
function mime(type: ReceiptContentType): string {
  return type.replace('_', '/');
}
function serialize(
  contribution: WithReceipt,
  options: { showAmount?: boolean; showReceipt?: boolean } = {},
) {
  const showAmount = options.showAmount ?? true;
  const showReceipt = options.showReceipt ?? true;
  const result: Record<string, unknown> = {
    id: contribution.id,
    collectionId: contribution.collectionId,
    stageId: contribution.stageId,
    memberId: contribution.memberId,
    userId: contribution.userId,
    paymentMethod: contribution.paymentMethod,
    paymentDate: dayString(contribution.paymentDate),
    status: contribution.status,
    createdAt: contribution.createdAt,
    createdByUserId: contribution.createdByUserId,
    statusChangedAt: contribution.statusChangedAt,
    statusChangedByUserId: contribution.statusChangedByUserId,
  };
  if (showAmount) result.amountMinor = contribution.amountMinor;
  if (showReceipt) {
    result.receipt = contribution.receipt
      ? {
          id: contribution.receipt.id,
          fileName: contribution.receipt.fileName,
          sizeBytes: contribution.receipt.sizeBytes,
          contentType: mime(contribution.receipt.contentType),
          createdAt: contribution.receipt.createdAt,
        }
      : null;
  }
  return result;
}
function assertLifecycle(actor: User, collection: Collection): void {
  const today = utcToday();
  const start = dayString(collection.startDate);
  const end = dayString(collection.endDate);
  if (collection.status === CollectionStatus.draft || dateIsBefore(today, start)) forbidden();
  if (collection.status === CollectionStatus.active) {
    if (dateIsAfter(today, end) && actor.role !== UserRole.admin) forbidden();
    return;
  }
  if (actor.role !== UserRole.admin) forbidden();
}
function assertModerator(actor: User): void {
  if (actor.role === UserRole.user) forbidden();
}
async function loadContribution(tx: Tx, id: string) {
  const contribution = await tx.contribution.findUnique({
    where: { id },
    include: { receipt: true },
  });
  if (!contribution) notFound();
  return contribution;
}
async function lockCollection(tx: Tx, id: string): Promise<Collection> {
  await tx.$queryRaw`SELECT id FROM collections WHERE id = ${id}::uuid FOR UPDATE`;
  const collection = await tx.collection.findUnique({ where: { id } });
  if (!collection) notFound();
  return collection;
}
async function lockContributionRow(tx: Tx, id: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM contributions WHERE id = ${id}::uuid FOR UPDATE`;
}

async function visibleContribution(
  tx: Tx,
  user: User,
  contribution: WithReceipt,
): Promise<boolean> {
  if (user.role !== UserRole.user) return true;
  const collection = await tx.collection.findUniqueOrThrow({
    where: { id: contribution.collectionId },
  });
  const membership = await tx.collectionMember.findFirst({
    where: { collectionId: collection.id, userId: user.id },
  });
  const contributionMember = await tx.collectionMember.findUnique({
    where: { id: contribution.memberId },
  });
  const visibility = contributionVisibility(user, membership, collection);
  return visibility.canSeeContribution({
    userId: contribution.userId,
    createdAt: contribution.createdAt,
    memberActive: contributionMember?.status === MemberStatus.active,
  });
}

@Injectable()
export class ContributionsService {
  constructor(private readonly unitOfWork: UnitOfWorkService) {}

  async list(user: User, collectionId: string, query: z.output<typeof contributionQuerySchema>) {
    return this.unitOfWork.execute(async ({ tx }) => {
      const collection = await tx.collection.findUnique({ where: { id: collectionId } });
      if (!collection) notFound();
      const privileged = user.role !== UserRole.user;
      const membership = await tx.collectionMember.findFirst({
        where: { collectionId, userId: user.id },
      });
      const activeMembership = membership?.status === MemberStatus.active;
      const formerStagedMembership =
        membership?.status === MemberStatus.removed && collection.type === CollectionType.staged;
      if (
        !privileged &&
        !activeMembership &&
        !formerStagedMembership &&
        collection.access === 'closed'
      )
        notFound();
      const removedFromRegularCollection = Boolean(
        !privileged &&
          membership?.status === MemberStatus.removed &&
          collection.type === CollectionType.regular,
      );
      if (removedFromRegularCollection) {
        return { items: [], page: query.page, pageSize: query.pageSize, totalItems: 0 };
      }
      const visibility = contributionVisibility(user, membership ?? null, collection);
      const othersFilter: Prisma.ContributionWhereInput = visibility.canSeeOthers
        ? { OR: [{ userId: user.id }, { member: { status: MemberStatus.active } }] }
        : { userId: user.id };
      const where: Prisma.ContributionWhereInput = {
        collectionId,
        ...(query.status ? { status: query.status } : {}),
        ...(query.stageId ? { stageId: query.stageId } : {}),
        ...(query.memberId ? { memberId: query.memberId } : {}),
        ...(privileged ? {} : othersFilter),
        ...(!privileged && visibility.cutoff ? { createdAt: { lte: visibility.cutoff } } : {}),
      };
      const [totalItems, items] = await Promise.all([
        tx.contribution.count({ where }),
        tx.contribution.findMany({
          where,
          include: { receipt: true },
          orderBy: { createdAt: 'desc' },
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
      ]);
      return {
        items: items.map((item) => {
          const own = item.userId === user.id;
          return serialize(item, {
            showAmount: visibility.showAmount(own),
            showReceipt: visibility.showReceipt(own),
          });
        }),
        page: query.page,
        pageSize: query.pageSize,
        totalItems,
      };
    });
  }

  async create(
    actor: User,
    collectionId: string,
    idempotencyKey: string,
    input: z.output<typeof contributionCreateSchema>,
  ) {
    try {
      return await this.unitOfWork.execute(async ({ tx, recordAudit }) => {
        const existing = await tx.contribution.findFirst({
          where: { createdByUserId: actor.id, idempotencyKey },
          include: { receipt: true },
        });
        if (existing) {
          if (existing.collectionId !== collectionId)
            conflict('Idempotency key was already used for another contribution');
          return { contribution: serialize(existing), replayed: true };
        }
        const collection = await lockCollection(tx, collectionId);
        assertLifecycle(actor, collection);
        const today = utcToday();
        const paymentDate = input.paymentDate ?? today;
        const collectionStart = dayString(collection.startDate);
        const collectionEnd = dayString(collection.endDate);
        const windowEnd = dateIsBefore(today, collectionEnd) ? today : collectionEnd;
        if (dateIsBefore(paymentDate, collectionStart) || dateIsAfter(paymentDate, windowEnd))
          badRequest('paymentDate must be within the collection period and not in the future');
        const privileged = actor.role !== UserRole.user;
        if (!privileged && input.paymentMethod !== PaymentMethod.bank_transfer) forbidden();
        if (!collection.paymentMethods.includes(input.paymentMethod))
          badRequest('paymentMethod is not allowed in this collection');
        if (!privileged && input.memberId) forbidden();

        const member = input.memberId
          ? await tx.collectionMember.findFirst({ where: { id: input.memberId, collectionId } })
          : await tx.collectionMember.findFirst({
              where: { collectionId, userId: actor.id, status: MemberStatus.active },
            });
        if (!member || member.status !== MemberStatus.active) notFound();

        let stage: Stage | null = null;
        if (collection.type === CollectionType.staged) {
          if (!input.stageId) badRequest('stageId is required for staged collections');
          stage = await tx.stage.findFirst({
            where: { id: input.stageId, collectionId, deletedAt: null },
          });
          if (!stage) badRequest('stageId must reference an active stage of this collection');
          if (dateIsAfter(dayString(stage.startDate), today))
            conflict('Future stages cannot be paid');
          const startStage = member.startStageId
            ? await tx.stage.findFirst({
                where: { id: member.startStageId, collectionId, deletedAt: null },
              })
            : null;
          if (startStage && stage.sequence < startStage.sequence)
            conflict('Stage precedes the member start stage');
        } else if (input.stageId) {
          badRequest('stageId is forbidden for regular collections');
        }

        let amountMinor: number;
        if (collection.amountType === CollectionAmountType.fixed) {
          if (input.amountMinor !== undefined)
            badRequest('amountMinor is forbidden for fixed-amount collections');
          amountMinor =
            collection.type === CollectionType.staged
              ? (stage?.fixedAmountMinor ?? 0)
              : (collection.fixedAmountMinor ?? 0);
          if (amountMinor < 1) throw new Error('Fixed amount configuration is invalid');
        } else {
          if (input.amountMinor === undefined)
            badRequest('amountMinor is required for free-amount collections');
          amountMinor = input.amountMinor;
        }

        const duplicate = await tx.contribution.findFirst({
          where: {
            memberId: member.id,
            stageId: stage?.id ?? null,
            status: { in: [ContributionStatus.pending, ContributionStatus.confirmed] },
          },
        });
        if (duplicate) duplicateActiveContribution();

        const participantClaim = !privileged;
        if (input.receiptUploadId) {
          await tx.$queryRaw`SELECT id FROM receipt_uploads WHERE id = ${input.receiptUploadId}::uuid FOR UPDATE`;
        }
        const upload = input.receiptUploadId
          ? await tx.receiptUpload.findUnique({ where: { id: input.receiptUploadId } })
          : null;
        const receiptRequired =
          participantClaim &&
          input.paymentMethod === PaymentMethod.bank_transfer &&
          collection.requireReceipt;
        if (receiptRequired && !upload) badRequest('receiptUploadId is required');
        if (
          upload &&
          (upload.userId !== actor.id || upload.usedAt || upload.expiresAt <= new Date())
        ) {
          badRequest('receiptUploadId is invalid, expired, or already used');
        }

        const status = privileged ? ContributionStatus.confirmed : ContributionStatus.pending;
        const now = new Date();
        const contribution = await tx.contribution.create({
          data: {
            collectionId,
            stageId: stage?.id ?? null,
            memberId: member.id,
            userId: member.userId,
            amountMinor,
            paymentMethod: input.paymentMethod,
            paymentDate: day(paymentDate),
            status,
            createdByUserId: actor.id,
            statusChangedAt: privileged ? now : null,
            statusChangedByUserId: privileged ? actor.id : null,
            idempotencyKey,
          },
        });
        let uploadedReceipt: Receipt | null = null;
        if (upload) {
          uploadedReceipt = await tx.receipt.create({
            data: {
              contributionId: contribution.id,
              fileName: upload.fileName,
              sizeBytes: upload.sizeBytes,
              contentType: upload.contentType,
              objectKey: upload.objectKey,
              uploadedByUserId: upload.userId,
            },
          });
          await tx.receiptUpload.update({
            where: { id: upload.id },
            data: { usedAt: now, contributionId: contribution.id },
          });
        }
        const result = await tx.contribution.findUniqueOrThrow({
          where: { id: contribution.id },
          include: { receipt: true },
        });
        await recordAudit({
          actorType: AuditActorType.user,
          actorUserId: actor.id,
          eventType: privileged
            ? 'contribution.created_by_moderator'
            : 'contribution.claimed_by_participant',
          objectType: AuditObjectType.contribution,
          objectId: contribution.id,
          collectionId,
          after: serialize(result) as Prisma.InputJsonValue,
        });
        if (uploadedReceipt) {
          await recordAudit({
            actorType: AuditActorType.user,
            actorUserId: actor.id,
            eventType: 'receipt.uploaded',
            objectType: AuditObjectType.receipt,
            objectId: uploadedReceipt.id,
            collectionId,
            after: {
              fileName: uploadedReceipt.fileName,
              sizeBytes: uploadedReceipt.sizeBytes,
              receiptId: uploadedReceipt.id,
              contributionId: contribution.id,
            },
          });
        }
        return { contribution: serialize(result), replayed: false };
      });
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 'P2002'
      ) {
        const existing = await this.unitOfWork.execute(async ({ tx }) =>
          tx.contribution.findFirst({
            where: { createdByUserId: actor.id, idempotencyKey },
            include: { receipt: true },
          }),
        );
        if (existing && existing.collectionId === collectionId)
          return { contribution: serialize(existing), replayed: true };
        duplicateActiveContribution();
      }
      throw error;
    }
  }

  async get(user: User, id: string) {
    return this.unitOfWork.execute(async ({ tx }) => {
      const contribution = await loadContribution(tx, id);
      if (!(await visibleContribution(tx, user, contribution))) notFound();
      const collection = await tx.collection.findUniqueOrThrow({
        where: { id: contribution.collectionId },
      });
      const own = contribution.userId === user.id;
      const membership = await tx.collectionMember.findFirst({
        where: { collectionId: collection.id, userId: user.id },
      });
      const visibility = contributionVisibility(user, membership ?? null, collection);
      const serialized = serialize(contribution, {
        showAmount: visibility.showAmount(own),
        showReceipt: visibility.showReceipt(own),
      });
      const canSeeNotes = visibility.showNotes(own);
      const result: Record<string, unknown> = { ...serialized };
      if (canSeeNotes) {
        const notes = await tx.note.findMany({
          where: { contributionId: id, deletedAt: null },
          orderBy: { createdAt: 'asc' },
        });
        result.notes = notes.map((note) => ({
          id: note.id,
          contributionId: note.contributionId,
          body: note.body,
          authorUserId: note.authorUserId,
          createdAt: note.createdAt,
          updatedAt: note.updatedAt,
          deletedAt: note.deletedAt,
        }));
      }
      return result;
    });
  }

  private async transition(
    actor: User,
    id: string,
    action: 'confirm' | 'reject' | 'revoke',
    reason?: string,
  ) {
    return this.unitOfWork.execute(async ({ tx, recordAudit }) => {
      const initial = await loadContribution(tx, id);
      const collection = await lockCollection(tx, initial.collectionId);
      await lockContributionRow(tx, id);
      const before = await loadContribution(tx, id);
      const privileged = actor.role !== UserRole.user;
      assertLifecycle(actor, collection);
      if (!privileged && (before.userId !== actor.id || action !== 'revoke')) forbidden();

      let from: ContributionStatus[];
      let to: ContributionStatus;
      if (action === 'confirm') {
        assertModerator(actor);
        from = [ContributionStatus.pending];
        to = ContributionStatus.confirmed;
      } else if (action === 'reject') {
        assertModerator(actor);
        from = [ContributionStatus.pending];
        to = ContributionStatus.rejected;
      } else {
        const ownPendingClaim =
          before.userId === actor.id && before.status === ContributionStatus.pending;
        from = privileged
          ? ownPendingClaim
            ? [ContributionStatus.pending]
            : [ContributionStatus.confirmed]
          : [ContributionStatus.pending];
        to = ContributionStatus.revoked;
      }
      const now = new Date();
      const updated = await tx.contribution.updateMany({
        where: { id, status: { in: from } },
        data: { status: to, statusChangedAt: now, statusChangedByUserId: actor.id },
      });
      if (updated.count !== 1) invalidStateTransition('Invalid contribution state transition');
      if (action === 'reject' && reason) {
        const note = await tx.note.create({
          data: { contributionId: id, body: reason, authorUserId: actor.id },
        });
        await recordAudit({
          actorType: AuditActorType.user,
          actorUserId: actor.id,
          eventType: 'contribution.note_added',
          objectType: AuditObjectType.note,
          objectId: note.id,
          collectionId: before.collectionId,
          after: { contributionId: id, body: reason },
        });
      }
      const contribution = await loadContribution(tx, id);
      await recordAudit({
        actorType: AuditActorType.user,
        actorUserId: actor.id,
        eventType:
          action === 'confirm'
            ? 'contribution.confirmed'
            : action === 'reject'
              ? 'contribution.rejected'
              : before.userId === actor.id && before.status === ContributionStatus.pending
                ? 'contribution.claim_revoked_by_participant'
                : 'contribution.mark_revoked_by_moderator',
        objectType: AuditObjectType.contribution,
        objectId: id,
        collectionId: before.collectionId,
        before: {
          status: before.status,
          statusChangedAt: before.statusChangedAt?.toISOString() ?? null,
          statusChangedByUserId: before.statusChangedByUserId,
        },
        after: {
          status: contribution.status,
          statusChangedAt: now.toISOString(),
          statusChangedByUserId: actor.id,
        },
      });
      return serialize(contribution);
    });
  }

  confirm(actor: User, id: string) {
    return this.transition(actor, id, 'confirm');
  }
  reject(actor: User, id: string, input: z.output<typeof contributionRejectSchema>) {
    return this.transition(actor, id, 'reject', input.reason);
  }
  revoke(actor: User, id: string) {
    return this.transition(actor, id, 'revoke');
  }
}
