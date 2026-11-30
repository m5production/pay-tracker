import assert from 'node:assert/strict';
import test from 'node:test';
import { AdminService } from '../src/admin/admin.service.js';
import { UserRole, UserStatus } from '../src/generated/prisma/client.js';
import { createTestConfig } from './test-config.js';

function serviceWithSingleActiveAdmin(): AdminService {
  const admin = {
    id: '00000000-0000-0000-0000-000000000001',
    email: 'admin@example.test',
    displayName: 'Admin',
    passwordHash: 'hash',
    role: UserRole.admin,
    status: UserStatus.active,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    deletedByUserId: null,
  };
  const tx = {
    $queryRaw: async () => [],
    user: {
      findUnique: async () => admin,
      count: async () => 1,
    },
    session: { updateMany: async () => ({ count: 0 }) },
  };
  const unitOfWork = {
    execute: async (work: (context: unknown) => Promise<unknown>) =>
      work({ tx, recordAudit: async () => ({}), enqueueOutbox: async () => ({}) }),
  };
  return new AdminService(unitOfWork as never, createTestConfig(undefined));
}

test('last active admin cannot be demoted', async () => {
  const service = serviceWithSingleActiveAdmin();
  await assert.rejects(
    service.updateUserRole(
      { id: '00000000-0000-0000-0000-000000000002' } as never,
      '00000000-0000-0000-0000-000000000001',
      { role: UserRole.user },
    ),
    (error: unknown) =>
      typeof error === 'object' &&
      error !== null &&
      'getStatus' in error &&
      typeof error.getStatus === 'function' &&
      error.getStatus() === 409,
  );
});

test('last active admin cannot be deleted', async () => {
  const service = serviceWithSingleActiveAdmin();
  await assert.rejects(
    service.deleteUser(
      { id: '00000000-0000-0000-0000-000000000002' } as never,
      '00000000-0000-0000-0000-000000000001',
    ),
    (error: unknown) =>
      typeof error === 'object' &&
      error !== null &&
      'getStatus' in error &&
      typeof error.getStatus === 'function' &&
      error.getStatus() === 409,
  );
});
