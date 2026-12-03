import { CollectionType, MemberStatus, UserRole } from '../generated/prisma/client.js';

/**
 * Single visibility policy for contribution data (BR-VIS-04..07, BR-MBR-06/07).
 * The collection card projection, the contributions list and the single
 * contribution endpoint must all derive their decisions from this policy so
 * that a viewer never sees different data in different endpoints.
 */
export interface VisibilityMembership {
  status: MemberStatus;
  removedAt: Date | null;
}

export interface VisibilityCollection {
  type: CollectionType;
  visibilityMembers: boolean;
  visibilityAmounts: boolean;
  visibilityComments: boolean;
}

export function contributionVisibility(
  viewer: { id: string; role: UserRole },
  membership: VisibilityMembership | null,
  collection: VisibilityCollection,
) {
  const privileged = viewer.role !== UserRole.user;
  const activeMember = membership?.status === MemberStatus.active;
  const formerStagedMember =
    collection.type === CollectionType.staged && membership?.status === MemberStatus.removed;
  const formerRegularMember =
    collection.type === CollectionType.regular && membership?.status === MemberStatus.removed;
  const participating = Boolean(activeMember || formerStagedMember);
  const canSeeOthers = participating && collection.visibilityMembers;
  const cutoff = formerStagedMember ? (membership?.removedAt ?? null) : null;

  return {
    privileged,
    participating,
    formerStagedMember,
    formerRegularMember: Boolean(formerRegularMember),
    canSeeOthers,
    cutoff,
    showAmount: (own: boolean) =>
      privileged || own || (canSeeOthers && collection.visibilityAmounts),
    showNotes: (own: boolean) =>
      privileged || own || (canSeeOthers && collection.visibilityComments),
    showReceipt: (own: boolean) => privileged || own,
    canSeeContribution: (contribution: {
      userId: string;
      createdAt: Date;
      memberActive: boolean;
    }) => {
      if (privileged) return true;
      if (formerRegularMember) return false;
      if (cutoff && contribution.createdAt > cutoff) return false;
      if (contribution.userId === viewer.id) return true;
      return canSeeOthers && contribution.memberActive;
    },
  };
}

export type ContributionVisibility = ReturnType<typeof contributionVisibility>;
