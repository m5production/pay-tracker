import type { CollectionDetails, Stage } from '@pay-tracker/contracts';

export function testStage(overrides: Partial<Stage> = {}): Stage {
  return {
    id: '55555555-5555-4555-8555-555555555555',
    collectionId: '44444444-4444-4444-8444-444444444444',
    sequence: 1,
    startDate: '2026-03-01',
    endDate: '2026-03-31',
    fixedAmountMinor: 50000,
    deletedAt: null,
    ...overrides,
  };
}

export function testCollection(overrides: Partial<CollectionDetails> = {}): CollectionDetails {
  return {
    id: '44444444-4444-4444-8444-444444444444',
    title: 'Подарок учителю',
    goal: 'Собрать на подарок к 8 марта',
    description: 'Описание сбора',
    startDate: '2026-03-01',
    endDate: '2026-03-31',
    type: 'regular',
    amountType: 'fixed',
    fixedAmountMinor: 50000,
    paymentMethods: ['bank_transfer'],
    requireReceipt: true,
    access: 'closed',
    visibility: { members: true, amounts: true, comments: true },
    status: 'draft',
    authorUserId: '11111111-1111-4111-8111-111111111111',
    memberCount: 5,
    createdAt: '2026-02-01T09:00:00.000Z',
    updatedAt: '2026-02-01T09:00:00.000Z',
    completedAt: null,
    cancelledAt: null,
    ...overrides,
  };
}
