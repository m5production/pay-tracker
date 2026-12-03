import { serializeUser } from '../auth/user-serializer.js';
import { notFound } from '../common/http/api-errors.js';
import {
  type Collection,
  CollectionAccess,
  type CollectionMember,
  CollectionStatus,
  CollectionType,
  type Contribution,
  ContributionStatus,
  MemberStatus,
  type Note,
  type Receipt,
  ReceiptContentType,
  type Stage,
  type User,
  UserRole,
} from '../generated/prisma/client.js';
import { contributionVisibility } from './contribution-visibility.js';

export type MemberWithUser = CollectionMember & { user: User };
export type ContributionWithRelations = Contribution & {
  receipt: Receipt | null;
  notes: Note[];
};
export type CollectionWithRelations = Collection & {
  stages: Stage[];
  members: MemberWithUser[];
  contributions: ContributionWithRelations[];
};

function dayString(value: Date): string {
  return value.toISOString().slice(0, 10);
}
function mime(type: ReceiptContentType): string {
  return type.replace('_', '/');
}
export function serializeProjectedStage(stage: Stage) {
  return {
    id: stage.id,
    collectionId: stage.collectionId,
    sequence: stage.sequence,
    startDate: dayString(stage.startDate),
    endDate: dayString(stage.endDate),
    fixedAmountMinor: stage.fixedAmountMinor,
    deletedAt: stage.deletedAt,
  };
}
function serializeProjectedMember(member: MemberWithUser) {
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
function serializeProjectedNote(note: Note) {
  return {
    id: note.id,
    contributionId: note.contributionId,
    body: note.body,
    authorUserId: note.authorUserId,
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
    deletedAt: note.deletedAt,
  };
}

export function serializeCollectionBase(
  collection: Collection,
  memberCount: number,
  includeAdministrativeFields: boolean,
) {
  const base: Record<string, unknown> = {
    id: collection.id,
    title: collection.title,
    goal: collection.goal,
    description: collection.description,
    startDate: dayString(collection.startDate),
    endDate: dayString(collection.endDate),
    type: collection.type,
    amountType: collection.amountType,
    fixedAmountMinor: collection.fixedAmountMinor,
    paymentMethods: collection.paymentMethods,
    status: collection.status,
    memberCount,
  };
  if (includeAdministrativeFields) {
    Object.assign(base, {
      requireReceipt: collection.requireReceipt,
      access: collection.access,
      visibility: {
        members: collection.visibilityMembers,
        amounts: collection.visibilityAmounts,
        comments: collection.visibilityComments,
      },
      authorUserId: collection.authorUserId,
      createdAt: collection.createdAt,
      updatedAt: collection.updatedAt,
      completedAt: collection.completedAt,
      cancelledAt: collection.cancelledAt,
    });
  }
  return base;
}

export function serializeProjectedContribution(
  contribution: ContributionWithRelations,
  options: { showAmount: boolean; showReceipt: boolean; showNotes: boolean },
) {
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
  if (options.showAmount) result.amountMinor = contribution.amountMinor;
  if (options.showReceipt) {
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
  if (options.showNotes) result.notes = contribution.notes.map(serializeProjectedNote);
  return result;
}

function activeMemberCount(collection: CollectionWithRelations): number {
  return collection.members.filter((member) => member.status === MemberStatus.active).length;
}

function computeTotals(
  collection: CollectionWithRelations,
  contributions: ContributionWithRelations[],
) {
  const activeMembers = collection.members.filter(
    (member) => member.status === MemberStatus.active,
  );
  const activeMemberIds = new Set(activeMembers.map((member) => member.id));
  const countable = contributions.filter((contribution) =>
    activeMemberIds.has(contribution.memberId),
  );
  const confirmed = countable.filter(
    (contribution) => contribution.status === ContributionStatus.confirmed,
  );
  const pending = countable.filter(
    (contribution) => contribution.status === ContributionStatus.pending,
  );
  const paidMemberIds = new Set(confirmed.map((contribution) => contribution.memberId));
  const sum = (items: ContributionWithRelations[]) =>
    items.reduce((total, contribution) => total + contribution.amountMinor, 0);
  const stageSequenceById = new Map(collection.stages.map((stage) => [stage.id, stage.sequence]));
  const requiredForStage = (stage: Stage) =>
    activeMembers.filter((member) => {
      const startSequence = member.startStageId
        ? (stageSequenceById.get(member.startStageId) ?? 1)
        : 1;
      return startSequence <= stage.sequence;
    });

  return {
    confirmedAmountMinor: sum(confirmed),
    pendingAmountMinor: sum(pending),
    paidMemberCount: paidMemberIds.size,
    unpaidMemberCount: activeMembers.length - paidMemberIds.size,
    stages:
      collection.type === CollectionType.staged
        ? collection.stages.map((stage) => {
            const required = requiredForStage(stage);
            const requiredIds = new Set(required.map((member) => member.id));
            const stageConfirmed = confirmed.filter(
              (contribution) =>
                contribution.stageId === stage.id && requiredIds.has(contribution.memberId),
            );
            const stagePending = pending.filter(
              (contribution) =>
                contribution.stageId === stage.id && requiredIds.has(contribution.memberId),
            );
            const stagePaidIds = new Set(
              stageConfirmed.map((contribution) => contribution.memberId),
            );
            return {
              stageId: stage.id,
              confirmedAmountMinor: sum(stageConfirmed),
              pendingAmountMinor: sum(stagePending),
              paidMemberCount: stagePaidIds.size,
              unpaidMemberCount: required.length - stagePaidIds.size,
            };
          })
        : [],
  };
}

type Totals = ReturnType<typeof computeTotals>;
function withoutAmounts(totals: Totals) {
  return {
    paidMemberCount: totals.paidMemberCount,
    unpaidMemberCount: totals.unpaidMemberCount,
    stages: totals.stages.map((stage) => ({
      stageId: stage.stageId,
      paidMemberCount: stage.paidMemberCount,
      unpaidMemberCount: stage.unpaidMemberCount,
    })),
  };
}

export function collectionListProjection(params: {
  collection: Collection;
  memberCount: number;
  membership: CollectionMember | null | undefined;
  user: User;
}) {
  const { collection, membership, user } = params;
  const privileged = user.role !== UserRole.user;
  const participating =
    membership?.status === MemberStatus.active ||
    (collection.type === CollectionType.staged && membership?.status === MemberStatus.removed);
  return serializeCollectionBase(collection, params.memberCount, privileged || participating);
}

export function collectionDetailsProjection(user: User, collection: CollectionWithRelations) {
  const privileged = user.role !== UserRole.user;
  const membership = collection.members.find((member) => member.userId === user.id);
  const activeMember = membership?.status === MemberStatus.active;
  const formerStagedMember =
    collection.type === CollectionType.staged && membership?.status === MemberStatus.removed;
  const publicNonMember =
    collection.status !== CollectionStatus.draft &&
    collection.access === CollectionAccess.open &&
    !activeMember &&
    !formerStagedMember;
  const visible =
    privileged ||
    (collection.status !== CollectionStatus.draft &&
      (activeMember || formerStagedMember || publicNonMember));
  if (!visible) notFound();

  const memberCount = activeMemberCount(collection);
  const stages = collection.stages.map(serializeProjectedStage);
  if (!privileged && publicNonMember) {
    return {
      ...serializeCollectionBase(collection, memberCount, false),
      stages,
    };
  }

  const visibility = contributionVisibility(user, membership ?? null, collection);
  const participating = visibility.participating;
  const canSeeMembers = privileged || visibility.canSeeOthers;
  const removalCutoff = visibility.cutoff;
  const visibleContributions = collection.contributions.filter((contribution) => {
    const contributionMember = collection.members.find(
      (member) => member.id === contribution.memberId,
    );
    return visibility.canSeeContribution({
      userId: contribution.userId,
      createdAt: contribution.createdAt,
      memberActive: contributionMember?.status === MemberStatus.active,
    });
  });

  const contributions = visibleContributions.map((contribution) => {
    const own = contribution.userId === user.id;
    return serializeProjectedContribution(contribution, {
      showAmount: visibility.showAmount(own),
      showReceipt: visibility.showReceipt(own),
      showNotes: visibility.showNotes(own),
    });
  });
  const aggregateContributions = collection.contributions.filter(
    (contribution) => !removalCutoff || contribution.createdAt <= removalCutoff,
  );
  const totals = computeTotals(collection, aggregateContributions);
  const members = canSeeMembers
    ? collection.members
        .filter((member) => privileged || member.status === MemberStatus.active)
        .map(serializeProjectedMember)
    : undefined;

  return {
    ...serializeCollectionBase(collection, memberCount, true),
    stages,
    ...(membership ? { viewerMembership: serializeProjectedMember(membership) } : {}),
    ...(members ? { members } : {}),
    contributions,
    ...(privileged || participating
      ? { totals: privileged || collection.visibilityAmounts ? totals : withoutAmounts(totals) }
      : {}),
    ...(privileged
      ? {
          pendingContributions: collection.contributions
            .filter((contribution) => contribution.status === ContributionStatus.pending)
            .map((contribution) =>
              serializeProjectedContribution(contribution, {
                showAmount: true,
                showReceipt: true,
                showNotes: false,
              }),
            ),
        }
      : {}),
  };
}
