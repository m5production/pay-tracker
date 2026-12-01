import type { UserRole, UserStatus } from '@pay-tracker/contracts';

export const userRoleLabels: Record<UserRole, string> = {
  user: 'Пользователь',
  moderator: 'Модератор',
  admin: 'Администратор',
};

export const userStatusLabels: Record<UserStatus, string> = {
  invited: 'Приглашён',
  active: 'Активен',
  deleted: 'Удалён',
};

export const userRoles = Object.keys(userRoleLabels) as UserRole[];
export const userStatuses = Object.keys(userStatusLabels) as UserStatus[];
