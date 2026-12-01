import assert from 'node:assert/strict';
import test from 'node:test';
import { HttpException } from '@nestjs/common';
import { AdminService } from '../src/admin/admin.service.js';
import { UserRole, UserStatus } from '../src/generated/prisma/client.js';
import { createTestConfig } from './test-config.js';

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
const actor = { id: '00000000-0000-0000-0000-000000000002' } as never;

function serviceWithSingleActiveAdmin(
  options: { duplicateEmailUser?: { id: string } } = {},
): AdminService {
  const tx = {
    $queryRaw: async () => [],
    user: {
      findUnique: async () => admin,
      findFirst: async () => options.duplicateEmailUser ?? null,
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

function isConflictWithCode(code: string) {
  return (error: unknown) => {
    assert.ok(error instanceof HttpException);
    assert.equal(error.getStatus(), 409);
    assert.equal((error.getResponse() as { code: string }).code, code);
    return true;
  };
}

test('last active admin cannot be demoted', async () => {
  const service = serviceWithSingleActiveAdmin();
  await assert.rejects(
    service.updateUserRole(actor, admin.id, { role: UserRole.user }),
    isConflictWithCode('last_admin_required'),
  );
});

test('last active admin cannot be deleted', async () => {
  const service = serviceWithSingleActiveAdmin();
  await assert.rejects(
    service.deleteUser(actor, admin.id),
    isConflictWithCode('last_admin_required'),
  );
});

test('admin profile update rejects an email used by another user', async () => {
  const service = serviceWithSingleActiveAdmin({
    duplicateEmailUser: { id: '00000000-0000-0000-0000-000000000003' },
  });
  await assert.rejects(
    service.updateUserProfile(actor, admin.id, { email: 'taken@example.test' }),
    isConflictWithCode('email_already_used'),
  );
});

test('invitation for an already activated user email is rejected', async () => {
  const service = serviceWithSingleActiveAdmin({ duplicateEmailUser: admin });
  await assert.rejects(
    service.createInvitation(actor, { email: admin.email }),
    isConflictWithCode('email_already_used'),
  );
});
