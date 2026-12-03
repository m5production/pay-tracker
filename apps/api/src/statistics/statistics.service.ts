import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { serializeProjectedContribution } from '../collections/collection-projection.js';
import { dateIsAfter, dateIsBefore, utcToday } from '../collections/stage-policy.js';
import { UnitOfWorkService } from '../database/unit-of-work.service.js';
import {
  type Collection,
  type CollectionMember,
  CollectionStatus,
  CollectionType,
  type Contribution,
  ContributionStatus,
  MemberStatus,
  type Receipt,
  type Stage,
  type User,
} from '../generated/prisma/client.js';
import { collectionsIntersectPeriod, paymentDateWithinPeriod } from './statistics-policy.js';

export const myStatisticsQuerySchema = z
  .object({
    from: z.iso.date(),
    to: z.iso.date(),
  })
  .refine((value) => value.from <= value.to);

type MembershipWithCollection = CollectionMember & {
  collection: Collection & { stages: Stage[] };
  startStage: Stage | null;
};
type ContributionWithReceipt = Contribution & { receipt: Receipt | null };

function day(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}
function dayString(value: Date): string {
  return value.toISOString().slice(0, 10);
}
function visibleForMembership(
  contribution: Contribution,
  membership: MembershipWithCollection,
): boolean {
  if (
    membership.status === MemberStatus.removed &&
    membership.collection.type === CollectionType.staged &&
    membership.removedAt &&
    contribution.createdAt > membership.removedAt
  ) {
    return false;
  }
  return true;
}

function unpaidForMembership(
  membership: MembershipWithCollection,
  contributions: ContributionWithReceipt[],
) {
  if (
    membership.status !== MemberStatus.active ||
    (membership.collection.status !== CollectionStatus.active &&
      membership.collection.status !== CollectionStatus.completed)
  ) {
    return [];
  }

  // Obligations that have not started yet are not due: future stages cannot be
  // paid (BR-STG-06), so they must not count as unpaid.
  const today = utcToday();
  if (dateIsBefore(today, dayString(membership.collection.startDate))) {
    return [];
  }

  const confirmed = contributions.filter(
    (contribution) => contribution.status === ContributionStatus.confirmed,
  );
  if (membership.collection.type === CollectionType.regular) {
    return confirmed.some((contribution) => contribution.stageId === null)
      ? []
      : [
          {
            stageId: null,
            dueDate: dayString(membership.collection.endDate),
            amountMinor: membership.collection.fixedAmountMinor,
          },
        ];
  }

  const firstSequence =
    membership.startStage && membership.startStage.deletedAt === null
      ? membership.startStage.sequence
      : 1;
  return membership.collection.stages
    .filter((stage) => stage.sequence >= firstSequence)
    .filter((stage) => !dateIsAfter(dayString(stage.startDate), today))
    .filter((stage) => !confirmed.some((contribution) => contribution.stageId === stage.id))
    .map((stage) => ({
      stageId: stage.id,
      dueDate: dayString(stage.endDate),
      amountMinor: stage.fixedAmountMinor,
    }));
}

@Injectable()
export class StatisticsService {
  constructor(private readonly unitOfWork: UnitOfWorkService) {}

  async getMyStatistics(user: User, query: z.output<typeof myStatisticsQuerySchema>) {
    return this.unitOfWork.execute(async ({ tx }) => {
      const from = day(query.from);
      const to = day(query.to);
      const memberships = (await tx.collectionMember.findMany({
        where: {
          userId: user.id,
          collection: {
            status: { not: CollectionStatus.draft },
            startDate: { lte: to },
            endDate: { gte: from },
          },
        },
        include: {
          startStage: true,
          collection: {
            include: {
              stages: {
                where: { deletedAt: null },
                orderBy: { sequence: 'asc' },
              },
            },
          },
        },
      })) as MembershipWithCollection[];
      const periodMemberships = memberships.filter((membership) =>
        collectionsIntersectPeriod(
          dayString(membership.collection.startDate),
          dayString(membership.collection.endDate),
          query.from,
          query.to,
        ),
      );

      const memberIds = periodMemberships.map((membership) => membership.id);
      const allContributions =
        memberIds.length === 0
          ? []
          : await tx.contribution.findMany({
              where: { memberId: { in: memberIds }, userId: user.id },
              include: { receipt: true },
              orderBy: [{ paymentDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
            });
      const contributionsByMember = new Map<string, ContributionWithReceipt[]>();
      for (const contribution of allContributions) {
        const existing = contributionsByMember.get(contribution.memberId) ?? [];
        existing.push(contribution);
        contributionsByMember.set(contribution.memberId, existing);
      }

      const collections = periodMemberships
        .map((membership) => {
          const membershipContributions = (contributionsByMember.get(membership.id) ?? []).filter(
            (contribution) => visibleForMembership(contribution, membership),
          );
          const periodContributions = membershipContributions.filter((contribution) =>
            paymentDateWithinPeriod(contribution.paymentDate, query.from, query.to),
          );
          return {
            collectionId: membership.collection.id,
            title: membership.collection.title,
            startDate: dayString(membership.collection.startDate),
            endDate: dayString(membership.collection.endDate),
            contributions: periodContributions.map((contribution) =>
              serializeProjectedContribution(
                { ...contribution, notes: [] },
                { showAmount: true, showReceipt: true, showNotes: false },
              ),
            ),
            unpaid: unpaidForMembership(membership, membershipContributions),
            _sortDate: membership.collection.startDate,
            _total: periodContributions
              .filter((contribution) => contribution.status === ContributionStatus.confirmed)
              .reduce((total, contribution) => total + contribution.amountMinor, 0),
          };
        })
        .sort((left, right) => {
          const byDate = left._sortDate.getTime() - right._sortDate.getTime();
          if (byDate !== 0) return byDate;
          const byTitle = left.title.localeCompare(right.title);
          return byTitle !== 0 ? byTitle : left.collectionId.localeCompare(right.collectionId);
        });

      return {
        from: query.from,
        to: query.to,
        totalConfirmedAmountMinor: collections.reduce((total, item) => total + item._total, 0),
        collections: collections.map(
          ({ _sortDate: _ignoredDate, _total: _ignoredTotal, ...item }) => item,
        ),
      };
    });
  }
}
