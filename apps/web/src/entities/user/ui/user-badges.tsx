import { Badge } from '@mantine/core';
import type { UserRole, UserStatus } from '@pay-tracker/contracts';

import { userRoleLabels, userStatusLabels } from '../model/labels';

const roleColors: Record<UserRole, string> = {
  user: 'gray',
  moderator: 'blue',
  admin: 'violet',
};

const statusColors: Record<UserStatus, string> = {
  invited: 'yellow',
  active: 'green',
  deleted: 'red',
};

export function UserRoleBadge({ role }: { role: UserRole }) {
  return (
    <Badge color={roleColors[role]} variant="light">
      {userRoleLabels[role]}
    </Badge>
  );
}

export function UserStatusBadge({ status }: { status: UserStatus }) {
  return (
    <Badge color={statusColors[status]} variant="light">
      {userStatusLabels[status]}
    </Badge>
  );
}
